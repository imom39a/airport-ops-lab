import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { sourceComparisonSchema, sourceConnectionSchema, type CustomerSchemaContext } from "../../packages/contracts/src/index.js";
import { schemaRollout } from "../support/product-customer-schema-fixture.js";
import { employee, identityCommand, productLab } from "../support/product-identity.js";
import { sourceProfile, sourceProvider } from "../support/source-lab.js";
import { LabClient } from "./helpers.js";
import test from "node:test";
import assert from "node:assert/strict";
import { canonicalKindSchema, customerFieldCatalogSchema, customerProjectionSchema, customerRegistrySchema, customerSchemaContextSchema, schemaBundleSchema, type CustomerProjection, type FieldDefinition, type FieldType, type LocalChange, type LocalEditRequest } from "../../packages/contracts/src/customer-schema.js";
import { heldSchemaRollout, nativeCustomerSchemaFixture } from "../support/product-customer-schema-fixture.js";
import { ProductClient } from "../support/product-identity.js";

test("Native Fields catalog and exact installation replace bounded query pages", async t => {
  const x = await nativeCustomerSchemaFixture(t);
  const seed = (await x.control()).records.find((record: { kind: string }) => record.kind === "flightLeg");
  assert.ok(seed);
  for (let index = 1; index <= 31; index++) await x.control({ record: { ...seed, externalId: `fields-flight-${String(index).padStart(2, "0")}`, data: { ...seed.data, operatingFlightNumber: String(700 + index), displayFlight: `LAB ${700 + index}` } } });
  assert.equal((await x.client.request(`${x.sourceRoot}/connections/${x.connection.id}/sync`, {}, { headers: x.headers })).status, 200);
  const rights = ["read", "write", "search", "export", "ai"].map(right => `customer.fields.${right}`);
  for (const id of rights) assert.equal((await x.client.request(`${x.root}/registry`, { id, label: id }, { headers: x.headers })).status, 201);
  const namespace = `custom.${x.tenantId}`;
  const fields: FieldDefinition[] = Array.from({ length: 26 }, (_, index) => ({ fieldId: `${namespace}.flightLeg.memo-${index}`, namespace, tenantId: x.tenantId, entityKind: "flightLeg", definitionRevision: 1,
    label: `Bounded memo ${index}`, meaning: `Synthetic bounded flight memo ${index}`, owner: "local", localScope: "tenant", type: { kind: "text", minLength: 0, maxLength: 256 }, nullable: true,
    applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [rights[0]!], write: [rights[1]!], search: [rights[2]!], export: [rights[3]!], ai: [rights[4]!] }, dependencies: [], lifecycle: "active" }));
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: x.tenantId, bundleId: "native-fields-pages", revision: 1, fields, forms: [], layouts: [], packs: [], mappings: [] });
  assert.equal((await x.client.request(`${x.root}/publish`, { expectedActiveRevision: 0, bundle }, { headers: x.headers })).status, 201);
  assert.equal((await x.client.request(`${x.root}/grants`, { actorId: x.actorId, permissions: ["schema.preview", ...rights], airlines: ["LAB"], stations: ["JFK"] }, { headers: x.headers })).status, 201);
  const selected = (route: string) => `${x.root}/${route}?${new URLSearchParams({ namespace: x.profile.namespace })}`;
  const catalogReply = await x.client.request(selected("field-catalog"));
  assert.equal(catalogReply.status, 200, JSON.stringify(catalogReply.body));
  const catalog = customerFieldCatalogSchema.parse(catalogReply.body);
  assert.deepEqual(catalog.fields, fields, "Metadata discovery must retain late authorized definitions beyond the value mask.");
  const query = { contractVersion: 1, kind: "flightLeg", fields: { required: [], optional: [fields[25]!.fieldId] }, filters: [], sorts: [], limit: 25, reader: { versions: [1], features: [] } };
  const read = await x.client.request(selected("query"), query, { headers: x.headers });
  assert.equal(read.status, 200, JSON.stringify(read.body));
  const first = customerProjectionSchema.parse(read.body);
  assert.equal(first.records.length, 25);
  assert.ok(first.nextCursor);
  assert.deepEqual(first.fields, [fields[25]!]);
  assert.ok(first.records.every(row => row.record.kind === "flightLeg" && row.record.namespace === x.profile.namespace && row.fields[0]?.value.state === "unset"));
  const nextReply = await x.client.request(selected("query"), { ...query, cursor: first.nextCursor }, { headers: x.headers });
  assert.equal(nextReply.status, 200, JSON.stringify(nextReply.body));
  const next = customerProjectionSchema.parse(nextReply.body);
  assert.equal(next.records.length, 7); assert.equal(next.nextCursor, null);
  assert.ok(next.records.every(row => !first.records.some(prior => prior.record.id === row.record.id)));
  const drift = await x.client.request(selected("query"), { ...query, kind: "passengerLeg", cursor: first.nextCursor }, { headers: x.headers });
  assert.equal(drift.status, 409); assert.equal(drift.body.error.code, "VIEW_REPLACEMENT_REQUIRED");
  assert.equal((await x.client.request(`${x.root}/field-catalog`)).status, 403, "Consumer values require an exact deliberate installation.");
  assert.equal((await x.client.request(`${x.root}/query?namespace=unavailable-account`, query, { headers: x.headers })).status, 403);
  for (const kind of canonicalKindSchema.options) {
    const result = await x.client.request(selected("query"), { ...query, kind, fields: { required: [], optional: [] } }, { headers: x.headers });
    assert.equal(result.status, 200, JSON.stringify({ kind, result }));
    assert.ok(customerProjectionSchema.parse(result.body).records.every(row => row.record.kind === kind));
  }
  const independent = await x.control(); assert.deepEqual(independent.effects, []); assert.deepEqual(independent.partyEffects, []);
  const evidence = join(".scratch/fields12/http", randomUUID()); await mkdir(evidence, { recursive: true });
  await writeFile(join(evidence, "catalog-pages.json"), JSON.stringify({ realm: "product", actorId: x.actorId, installation: (await x.client.request(selected("context"))).body.installation, query, catalog: catalogReply.body, first: read.body, next: nextReply.body, drift, provider: independent }, null, 2) + "\n");
  console.log(JSON.stringify({ evidence, firstRows: 25, replacementRows: 7, kinds: 16, effects: [], partyEffects: [] }));
});

test("Native Fields complete query budgets cursor expiry and separate rights remain bounded", async t => {
  let clock = Date.now();
  const x = await nativeCustomerSchemaFixture(t); await x.lab.stop();
  x.client.base = await x.lab.start({ now: () => clock, integrationProfiles: [x.profile], productPlatform: { rolloutProvider: schemaRollout } });
  const seed = (await x.control()).records.find((record: { kind: string }) => record.kind === "flightLeg"); assert.ok(seed);
  await x.control({ record: { ...seed, externalId: "native-budget-second-flight", data: { ...seed.data, operatingFlightNumber: "103", displayFlight: "LAB 103" } } });
  assert.equal((await x.client.request(`${x.sourceRoot}/connections/${x.connection.id}/sync`, {}, { headers: x.headers })).status, 200);
  const rights = ["read", "write", "search", "export", "ai"].map(right => `customer.budget.${right}`);
  for (const id of rights) assert.equal((await x.client.request(`${x.root}/registry`, { id, label: id }, { headers: x.headers })).status, 201);
  const namespace = `custom.${x.tenantId}`, fields: FieldDefinition[] = Array.from({ length: 200 }, (_, index) => ({ fieldId: `${namespace}.flightLeg.value-${index}`, namespace, tenantId: x.tenantId, entityKind: "flightLeg", definitionRevision: 1,
    label: `Budget field ${index}`, meaning: "Synthetic bounded field value", owner: "local", localScope: "tenant", type: index >= 198 ? { kind: "decimal", precision: 38, scale: 6 } : { kind: "text", minLength: 0, maxLength: 256 }, nullable: true,
    applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [rights[0]!], write: [rights[1]!], search: [rights[2]!], export: [rights[3]!], ai: [rights[4]!] }, dependencies: [], lifecycle: "active" }));
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: x.tenantId, bundleId: "native-bounded-query", revision: 1, fields, forms: [], layouts: [], packs: [], mappings: [] });
  assert.equal((await x.client.request(`${x.root}/publish`, { expectedActiveRevision: 0, bundle }, { headers: x.headers })).status, 201);
  const grant = (permissions: string[]) => x.client.request(`${x.root}/grants`, { actorId: x.actorId, permissions, airlines: ["LAB"], stations: ["JFK"] }, { headers: x.headers });
  assert.equal((await grant(["schema.preview", rights[0]!, rights[1]!])).status, 201);
  const selected = (route: string) => `${x.root}/${route}?${new URLSearchParams({ namespace: x.profile.namespace })}`;
  const catalogReply = await x.client.request(selected("field-catalog")); assert.equal(catalogReply.status, 200); assert.deepEqual(customerFieldCatalogSchema.parse(catalogReply.body).fields, fields);
  const query = { contractVersion: 1, kind: "flightLeg", fields: { required: [fields[199]!.fieldId], optional: [] }, filters: [], sorts: [], limit: 100, reader: { versions: [1], features: [] } };
  const current = await x.client.request(selected("query"), query, { headers: x.headers }); assert.equal(current.status, 200);
  const rows = customerProjectionSchema.parse(current.body).records; assert.equal(rows.length, 2); assert.deepEqual(current.body.fields, [fields[199]!]);
  const context = customerSchemaContextSchema.parse((await x.client.request(selected("context"))).body);
  for (const [displayFlight, value] of [["LAB 102", "9007199254740992.000001"], ["LAB 103", "9007199254740992.000002"]]) {
    const row = rows.find(row => row.record.kind === "flightLeg" && row.record.data.displayFlight === displayFlight); assert.ok(row);
    const request = { operationId: randomUUID(), entity: { tenantId: row.record.tenantId, namespace: row.record.namespace, kind: row.record.kind, id: row.record.id }, scope: { tenantId: x.tenantId, installationId: context.installation.id, environment: context.installation.environment }, schemaRevision: 1, expectedContributionRevision: 0,
      changes: [{ fieldId: fields[199]!.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "decimal", value } } }] };
    assert.equal((await x.client.request(selected("edits"), request, { headers: x.headers })).status, 201);
  }
  const sorted = { ...query, sorts: [{ fieldId: fields[199]!.fieldId, direction: "asc" }] };
  const searchDenied = await x.client.request(selected("query"), sorted, { headers: x.headers }); assert.equal(searchDenied.status, 403); assert.equal(searchDenied.body.error.code, "FIELD_UNAVAILABLE");
  const exportDenied = await x.client.request(selected("export"), query, { headers: x.headers }); assert.equal(exportDenied.status, 422); assert.equal(exportDenied.body.error.code, "FIELD_UNAVAILABLE");
  const toolDenied = await x.client.request(selected("tool"), query, { headers: x.headers }); assert.equal(toolDenied.status, 422); assert.equal(toolDenied.body.error.code, "FIELD_UNAVAILABLE");
  assert.equal((await grant(["schema.preview", ...rights])).status, 201);
  const ordered = await x.client.request(selected("query"), sorted, { headers: x.headers }); assert.equal(ordered.status, 200);
  assert.deepEqual(ordered.body.records.map((row: CustomerProjection["records"][number]) => row.fields[0]!.value), [{ state: "known", value: { type: "decimal", value: "9007199254740992.000001" } }, { state: "known", value: { type: "decimal", value: "9007199254740992.000002" } }]);
  const mask = [...fields.slice(0, 19).map(field => field.fieldId), fields[199]!.fieldId], within = { ...query, fields: { required: mask, optional: [] }, filters: Array.from({ length: 5 }, (_, index) => ({ fieldId: fields[index]!.fieldId, op: "isUnset" })), sorts: [{ fieldId: fields[199]!.fieldId, direction: "asc" }, { fieldId: fields[0]!.fieldId, direction: "desc" }, { fieldId: fields[1]!.fieldId, direction: "asc" }] };
  const bounded = await x.client.request(selected("query"), within, { headers: x.headers }); assert.equal(bounded.status, 200); assert.equal(bounded.body.fields.length, 20);
  const completeOverflow = await x.client.request(selected("query"), { ...within, sorts: [{ fieldId: fields[198]!.fieldId, direction: "asc" }] }, { headers: x.headers }); assert.equal(completeOverflow.status, 422); assert.equal(completeOverflow.body.error.code, "LIMIT_EXCEEDED");
  const failures = [];
  for (const invalid of [{ ...within, filters: [...within.filters, { fieldId: fields[5]!.fieldId, op: "isUnset" }] }, { ...within, sorts: [...within.sorts, { fieldId: fields[2]!.fieldId, direction: "asc" }] }, { ...query, limit: 101 }, { ...query, fields: { required: fields.slice(0, 21).map(field => field.fieldId), optional: [] } }]) {
    const result = await x.client.request(selected("query"), invalid, { headers: x.headers }); assert.equal(result.status, 400); failures.push(result);
  }
  const unsupported = await x.client.request(selected("query"), { ...query, reader: { versions: [2], features: [] } }, { headers: x.headers }); assert.equal(unsupported.status, 422); assert.equal(unsupported.body.error.code, "SCHEMA_UPGRADE_REQUIRED");
  const paged = { ...query, limit: 1 }, initial = await x.client.request(selected("query"), paged, { headers: x.headers }); assert.equal(initial.status, 200); assert.ok(initial.body.nextCursor);
  clock += 60001;
  const expired = await x.client.request(selected("query"), { ...paged, cursor: initial.body.nextCursor }, { headers: x.headers }); assert.equal(expired.status, 410); assert.equal(expired.body.error.code, "CURSOR_EXPIRED");
  const oldest = await x.client.request(selected("query"), paged, { headers: x.headers }); assert.equal(oldest.status, 200); assert.ok(oldest.body.nextCursor);
  for (let index = 0; index < 100; index++) { ++clock; assert.equal((await x.client.request(selected("query"), paged, { headers: x.headers })).status, 200); }
  const evicted = await x.client.request(selected("query"), { ...paged, cursor: oldest.body.nextCursor }, { headers: x.headers }); assert.equal(evicted.status, 410); assert.equal(evicted.body.error.code, "CURSOR_EXPIRED");
  const independent = await x.control(); assert.deepEqual(independent.effects, []); assert.deepEqual(independent.partyEffects, []);
  const evidence = join(".scratch/fields12/http", randomUUID()); await mkdir(evidence, { recursive: true });
  await writeFile(join(evidence, "query-budgets.json"), JSON.stringify({ definitions: catalogReply.body.fields.length, current, searchDenied, exportDenied, toolDenied, ordered, bounded, completeOverflow, failures, unsupported, initial, expired, oldest, evicted, effects: independent.effects, partyEffects: independent.partyEffects }, null, 2) + "\n");
  console.log(JSON.stringify({ evidence, definitions: 200, mask: 20, filters: 5, sorts: 3, cursorSeconds: 60, savedPageBound: 100, effects: [], partyEffects: [] }));
});

test("Native Fields stream withdraws protected delivery with its rollout", async t => {
  let enabled = true, clock = Date.now();
  const rollout = { ...schemaRollout, async resolveBooleanEvaluation(key: string, fallback: boolean) {
    return { value: key === "ui.customer-fields" ? enabled : ["ui.sources", "ui.workspace-admin"].includes(key) ? true : fallback, reason: "STATIC" };
  } };
  const x = await nativeCustomerSchemaFixture(t, { rollout });
  await x.lab.stop();
  x.client.base = await x.lab.start({ now: () => clock, integrationProfiles: [x.profile], productPlatform: { rolloutProvider: rollout } });
  assert.equal((await x.client.request(`${x.root}/grants`, { actorId: x.actorId, permissions: ["schema.preview"], airlines: ["LAB"], stations: ["JFK"] }, { headers: x.headers })).status, 201);
  const controller = new AbortController(); t.after(async () => { controller.abort(); });
  const response = await fetch(`${x.client.base}${x.root}/events?${new URLSearchParams({ namespace: x.profile.namespace })}`, { headers: { Cookie: x.client.cookie }, signal: controller.signal });
  assert.equal(response.status, 200); assert.ok(response.body);
  const reader = response.body.getReader(), decoder = new TextDecoder(); let buffered = "";
  const frame = async () => {
    for (;;) {
      const boundary = buffered.indexOf("\n\n");
      if (boundary !== -1) { const value = buffered.slice(0, boundary); buffered = buffered.slice(boundary + 2); return value; }
      const chunk = await reader.read(); if (chunk.done) return "closed";
      buffered += decoder.decode(chunk.value, { stream: true });
    }
  };
  const initial = await frame(); assert.match(initial, /event: snapshot/);
  enabled = false; clock += 15001;
  const afterWithdrawal = await frame();
  assert.equal(afterWithdrawal.includes("WITHDRAWN-PRIVATE-GATE"), false, "A live connection cannot deliver protected source facts after rollout withdrawal.");
  assert.match(afterWithdrawal, /event: context|^closed$/);
  const independent = await x.control(); assert.deepEqual(independent.effects, []); assert.deepEqual(independent.partyEffects, []);
  const evidence = join(".scratch/fields12/http", randomUUID()); await mkdir(evidence, { recursive: true });
  await writeFile(join(evidence, "stream-withdrawal.json"), JSON.stringify({ initial, afterWithdrawal, effects: independent.effects, partyEffects: independent.partyEffects }, null, 2) + "\n");
  console.log(JSON.stringify({ evidence, withdrawal: true, effects: [], partyEffects: [] }));
});

test("Native Fields local originals keep immutable edits outside rollout", async t => {
  let enabled = true;
  const rollout = { ...schemaRollout, async resolveBooleanEvaluation(key: string, fallback: boolean) {
    return { value: key === "ui.customer-fields" ? enabled : ["ui.sources", "ui.workspace-admin"].includes(key) ? true : fallback, reason: "STATIC" };
  } };
  const x = await nativeCustomerSchemaFixture(t, { rollout });
  const rights = ["read", "write"].map(right => `customer.original.${right}`);
  for (const id of rights) assert.equal((await x.client.request(`${x.root}/registry`, { id, label: id }, { headers: x.headers })).status, 201);
  const namespace = `custom.${x.tenantId}`, field: FieldDefinition = { fieldId: `${namespace}.flightLeg.owner`, namespace, tenantId: x.tenantId, entityKind: "flightLeg", definitionRevision: 1,
    label: "Local assistance owner", meaning: "Synthetic staff coordination; no airline operation", owner: "local", localScope: "tenant", type: { kind: "reference", targetKinds: ["staffActor"], namespace: "tenant-staff", cardinality: "one", lifecycle: "unavailable-on-missing" }, nullable: true,
    applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [rights[0]!], write: [rights[1]!], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" };
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: x.tenantId, bundleId: "native-local-original", revision: 1, fields: [field], forms: [], layouts: [], packs: [], mappings: [] });
  assert.equal((await x.client.request(`${x.root}/publish`, { expectedActiveRevision: 0, bundle }, { headers: x.headers })).status, 201);
  const permissions = ["schema.preview", "staff.reference.read", ...rights];
  const grant = (current: string[]) => x.client.request(`${x.root}/grants`, { actorId: x.actorId, permissions: current, airlines: ["LAB"], stations: ["JFK"] }, { headers: x.headers });
  assert.equal((await grant(permissions)).status, 201);
  const params = new URLSearchParams({ namespace: x.profile.namespace }), selected = (route: string) => `${x.root}/${route}?${params}`;
  const context = customerSchemaContextSchema.parse((await x.client.request(selected("context"))).body);
  const targets = await x.client.request(selected("staff-targets")); assert.equal(targets.status, 200);
  const target = targets.body.targets.find((value: { id: string; available: boolean }) => value.id === x.actorId && value.available); assert.ok(target);
  const snapshot = await x.client.request(selected("query"), { contractVersion: 1, kind: "flightLeg", fields: { required: [field.fieldId], optional: [] }, filters: [], sorts: [], limit: 25, reader: { versions: [1], features: [] } }, { headers: x.headers });
  assert.equal(snapshot.status, 200);
  const row = customerProjectionSchema.parse(snapshot.body).records[0]!; assert.ok(row);
  const request = { operationId: randomUUID(), entity: { tenantId: row.record.tenantId, namespace: row.record.namespace, kind: row.record.kind, id: row.record.id },
    scope: { tenantId: x.tenantId, installationId: context.installation.id, environment: context.installation.environment }, schemaRevision: 1, expectedContributionRevision: 0,
    changes: [{ fieldId: field.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "reference", value: { tenantId: x.tenantId, namespace: "tenant-staff", kind: "staffActor", id: target.id } } } }] };
  const saved = await x.client.request(selected("edits"), request, { headers: x.headers }); assert.equal(saved.status, 201, JSON.stringify(saved.body));
  enabled = false;
  const path = `/api/v1/app/operations/originals/customer-fields/workspaces/${x.workspaceId}/operations/${request.operationId}?${params}`;
  const recovered = await x.client.request(path);
  assert.equal(recovered.status, 200, JSON.stringify(recovered.body));
  assert.deepEqual(recovered.body, { actorId: x.actorId, request, receipt: saved.body });
  const denied = await x.client.request(selected("edits"), { ...request, operationId: randomUUID(), expectedContributionRevision: 1 }, { headers: x.headers });
  assert.equal(denied.status, 404); assert.equal(denied.body.error.code, "MODULE_WITHDRAWN");
  enabled = true;
  const retired = schemaBundleSchema.parse({ ...bundle, revision: 2, fields: [{ ...field, definitionRevision: 2, lifecycle: "retired" }] });
  assert.equal((await x.client.request(`${x.root}/publish`, { expectedActiveRevision: 1, bundle: retired }, { headers: x.headers })).status, 201);
  assert.deepEqual((await x.client.request(path)).body, { actorId: x.actorId, request, receipt: saved.body });
  assert.equal((await grant(["schema.preview", "staff.reference.read"])).status, 201);
  const hidden = await x.client.request(path); assert.equal(hidden.status, 404); assert.equal(hidden.body.error.code, "RECEIPT_UNAVAILABLE");
  assert.equal((await grant(permissions)).status, 201);
  assert.deepEqual((await x.client.request(path)).body, { actorId: x.actorId, request, receipt: saved.body });
  const changed = await x.client.request(selected("edits"), { ...request, changes: [{ fieldId: field.fieldId, definitionRevision: 1, op: "unset" }] }, { headers: x.headers });
  assert.equal(changed.status, 409); assert.equal(changed.body.error.code, "OPERATION_ID_REUSED");
  const independent = await x.control(); assert.deepEqual(independent.effects, []); assert.deepEqual(independent.partyEffects, []);
  const evidence = join(".scratch/fields12/http", randomUUID()); await mkdir(evidence, { recursive: true });
  await writeFile(join(evidence, "local-original.json"), JSON.stringify({ request, saved, recovered, rolloutDenial: denied, retiredRevision: 2, hidden, alteredReuse: changed, provider: independent }, null, 2) + "\n");
  console.log(JSON.stringify({ evidence, originalRelease: 1, currentRelease: 2, originalContribution: 1, effects: [], partyEffects: [] }));
});

test("Native Fields local original context witness tracks current authorization", async t => {
  let enabled = true;
  const rollout = { ...schemaRollout, async resolveBooleanEvaluation(key: string, fallback: boolean) {
    return { value: key === "ui.customer-fields" ? enabled : ["ui.sources", "ui.workspace-admin"].includes(key) ? true : fallback, reason: "STATIC" };
  } };
  const x = await nativeCustomerSchemaFixture(t, { rollout });
  const rights = ["read", "write"].map(right => `customer.witness.${right}`);
  for (const id of rights) assert.equal((await x.client.request(`${x.root}/registry`, { id, label: id }, { headers: x.headers })).status, 201);
  const namespace = `custom.${x.tenantId}`, field: FieldDefinition = { fieldId: `${namespace}.flightLeg.memo`, namespace, tenantId: x.tenantId, entityKind: "flightLeg", definitionRevision: 1,
    label: "Retained witness memo", meaning: "A synthetic local memo with current receipt visibility", owner: "local", localScope: "tenant", type: { kind: "text", minLength: 0, maxLength: 256 }, nullable: true,
    applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [rights[0]!], write: [rights[1]!], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" };
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: x.tenantId, bundleId: "original-context-witness", revision: 1, fields: [field], forms: [], layouts: [], packs: [], mappings: [] });
  assert.equal((await x.client.request(`${x.root}/publish`, { expectedActiveRevision: 0, bundle }, { headers: x.headers })).status, 201);
  const permissions = ["schema.preview", ...rights], grant = (current: string[]) => x.client.request(`${x.root}/grants`, { actorId: x.actorId, permissions: current, airlines: ["LAB"], stations: ["JFK"] }, { headers: x.headers });
  assert.equal((await grant(permissions)).status, 201);
  const params = new URLSearchParams({ namespace: x.profile.namespace }), selected = (route: string) => `${x.root}/${route}?${params}`;
  const context = customerSchemaContextSchema.parse((await x.client.request(selected("context"))).body);
  const row = customerProjectionSchema.parse((await x.client.request(selected("query"), { contractVersion: 1, kind: "flightLeg", fields: { required: [field.fieldId], optional: [] }, filters: [], sorts: [], limit: 25, reader: { versions: [1], features: [] } }, { headers: x.headers })).body).records[0]!; assert.ok(row);
  const request = { operationId: randomUUID(), entity: { tenantId: row.record.tenantId, namespace: row.record.namespace, kind: row.record.kind, id: row.record.id },
    scope: { tenantId: x.tenantId, installationId: context.installation.id, environment: context.installation.environment }, schemaRevision: 1, expectedContributionRevision: 0,
    changes: [{ fieldId: field.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value: "Protected original memo" } } }] };
  const saved = await x.client.request(selected("edits"), request, { headers: x.headers }); assert.equal(saved.status, 201);
  const originalRoot = `/api/v1/app/operations/originals/customer-fields/workspaces/${x.workspaceId}/operations/${request.operationId}`, path = `${originalRoot}/context?${params}`;
  enabled = false;
  const first = await x.client.request(path); assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.deepEqual(Object.keys(first.body).sort(), ["context", "viewId"]);
  assert.deepEqual(customerSchemaContextSchema.parse(first.body.context), context);
  assert.match(first.body.viewId, /^[a-f0-9]{64}$/);
  enabled = true;
  assert.equal((await grant(["schema.preview", rights[1]!])).status, 201);
  const hidden = await x.client.request(path); assert.equal(hidden.status, 404); assert.equal(hidden.body.error.code, "RECEIPT_UNAVAILABLE");
  assert.equal((await grant(permissions)).status, 201);
  const restored = await x.client.request(path); assert.equal(restored.status, 200);
  assert.deepEqual(restored.body.context.permissions, first.body.context.permissions);
  assert.notEqual(restored.body.context.permissionRevision, first.body.context.permissionRevision);
  assert.notEqual(restored.body.viewId, first.body.viewId);
  const currentWorkspace = await x.client.request(`${x.sourceRoot}/grants`, { actorId: x.actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] }, { headers: x.headers });
  assert.equal(currentWorkspace.status, 201);
  const workspaceChanged = await x.client.request(path); assert.equal(workspaceChanged.status, 200);
  assert.equal(workspaceChanged.body.context.permissionRevision, restored.body.context.permissionRevision);
  assert.notEqual(workspaceChanged.body.viewId, restored.body.viewId, "The existing current workspace visibility version is part of the receipt witness.");
  const retired = schemaBundleSchema.parse({ ...bundle, revision: 2, fields: [{ ...field, definitionRevision: 2, lifecycle: "retired" }] });
  assert.equal((await x.client.request(`${x.root}/publish`, { expectedActiveRevision: 1, bundle: retired }, { headers: x.headers })).status, 201);
  const afterRelease = await x.client.request(path); assert.equal(afterRelease.status, 200); assert.equal(afterRelease.body.context.activeRevision, 2);
  assert.deepEqual((await x.client.request(`${originalRoot}?${params}`)).body, { actorId: x.actorId, request, receipt: saved.body });
  const missingScope = await x.client.request(`${originalRoot}/context`); assert.equal(missingScope.status, 403); assert.equal(missingScope.body.error.code, "INSTALLATION_SCOPE_REQUIRED");
  const independent = await x.control(); assert.deepEqual(independent.effects, []); assert.deepEqual(independent.partyEffects, []);
  const evidence = join(".scratch/fields12/http", randomUUID()); await mkdir(evidence, { recursive: true });
  await writeFile(join(evidence, "original-context-witness.json"), JSON.stringify({ request, saved, first, hidden, restored, workspaceChanged, afterRelease, missingScope, effects: independent.effects, partyEffects: independent.partyEffects }, null, 2) + "\n");
  console.log(JSON.stringify({ evidence, permissionWitnessChanged: true, workspaceWitnessChanged: true, originalRelease: 1, currentRelease: 2, effects: [], partyEffects: [] }));
});

test("Explicit Legacy Fields original recovery shares current schema authority", async t => {
  const x = await nativeCustomerSchemaFixture(t), legacy = await LabClient.create(x.lab.base); await legacy.staff();
  const actorId = (await legacy.request("/session")).body.actorId; assert.notEqual(actorId, x.actorId);
  assert.equal((await x.client.request(`/api/v1/app/operations/platform/tenants/${x.tenantId}/memberships`, { actorId, role: "member" }, { headers: x.headers })).status, 201);
  assert.equal((await x.client.request(`${x.sourceRoot}/grants`, { actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] }, { headers: x.headers })).status, 201);
  const rights = ["read", "write"].map(right => `customer.legacy-original.${right}`);
  for (const id of rights) assert.equal((await x.client.request(`${x.root}/registry`, { id, label: id }, { headers: x.headers })).status, 201);
  const namespace = `custom.${x.tenantId}`, field: FieldDefinition = { fieldId: `${namespace}.flightLeg.memo`, namespace, tenantId: x.tenantId, entityKind: "flightLeg", definitionRevision: 1,
    label: "Legacy retained local memo", meaning: "Synthetic information through explicit Legacy credentials", owner: "local", localScope: "tenant", type: { kind: "text", minLength: 0, maxLength: 256 }, nullable: true,
    applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [rights[0]!], write: [rights[1]!], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" };
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: x.tenantId, bundleId: "legacy-original-schema", revision: 1, fields: [field], forms: [], layouts: [], packs: [], mappings: [] });
  assert.equal((await x.client.request(`${x.root}/publish`, { expectedActiveRevision: 0, bundle }, { headers: x.headers })).status, 201);
  const permissions = ["schema.preview", ...rights], grant = (current: string[]) => x.client.request(`${x.root}/grants`, { actorId, permissions: current, airlines: ["LAB"], stations: ["JFK"] }, { headers: x.headers });
  assert.equal((await grant(permissions)).status, 201);
  const params = new URLSearchParams({ namespace: x.profile.namespace }), root = `/platform/workspaces/${x.workspaceId}/customer-schema`, selected = (route: string) => `${root}/${route}?${params}`;
  const requestLegacy = async (path: string, input?: unknown) => {
    const reply = await legacy.request(path, input);
    await appendFile(join(x.evidence, "legacy-original-http.jsonl"), JSON.stringify({ realm: "legacy", method: input === undefined ? "GET" : "POST", path, submitted: input ?? null, status: reply.status, returned: reply.body }) + "\n");
    return reply;
  };
  const context = customerSchemaContextSchema.parse((await requestLegacy(selected("context"))).body);
  const query = await requestLegacy(selected("query"), { contractVersion: 1, kind: "flightLeg", fields: { required: [field.fieldId], optional: [] }, filters: [], sorts: [], limit: 25, reader: { versions: [1], features: [] } }); assert.equal(query.status, 200);
  const row = customerProjectionSchema.parse(query.body).records.find(row => row.record.kind === "flightLeg" && row.record.data.displayFlight === "LAB 102"); assert.ok(row);
  const request = { operationId: randomUUID(), entity: { tenantId: row.record.tenantId, namespace: row.record.namespace, kind: row.record.kind, id: row.record.id },
    scope: { tenantId: x.tenantId, installationId: context.installation.id, environment: context.installation.environment }, schemaRevision: 1, expectedContributionRevision: 0,
    changes: [{ fieldId: field.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value: "Original Legacy memo" } } }] };
  const saved = await requestLegacy(selected("edits"), request); assert.equal(saved.status, 201);
  const originalRoot = `/originals/customer-fields/workspaces/${x.workspaceId}/operations/${request.operationId}`, originalPath = `${originalRoot}?${params}`, witnessPath = `${originalRoot}/context?${params}`;
  const recovered = await requestLegacy(originalPath); assert.equal(recovered.status, 200, JSON.stringify(recovered.body)); assert.deepEqual(recovered.body, { actorId, request, receipt: saved.body });
  const witness = await requestLegacy(witnessPath); assert.equal(witness.status, 200); assert.deepEqual(witness.body.context, context); assert.match(witness.body.viewId, /^[a-f0-9]{64}$/);
  const repeated = await requestLegacy(selected("edits"), request); assert.equal(repeated.status, 201); assert.deepEqual(repeated.body, saved.body);
  assert.equal((await grant(["schema.preview", rights[1]!])).status, 201);
  const hidden = await requestLegacy(originalPath); assert.equal(hidden.status, 404); assert.equal(hidden.body.error.code, "RECEIPT_UNAVAILABLE");
  assert.equal((await requestLegacy(witnessPath)).status, 404);
  assert.equal((await grant(permissions)).status, 201);
  const restored = await requestLegacy(witnessPath); assert.equal(restored.status, 200); assert.notEqual(restored.body.viewId, witness.body.viewId); assert.notEqual(restored.body.context.permissionRevision, witness.body.context.permissionRevision);
  const retired = schemaBundleSchema.parse({ ...bundle, revision: 2, fields: [{ ...field, definitionRevision: 2, lifecycle: "retired" }] });
  assert.equal((await x.client.request(`${x.root}/publish`, { expectedActiveRevision: 1, bundle: retired }, { headers: x.headers })).status, 201);
  assert.deepEqual((await requestLegacy(originalPath)).body, { actorId, request, receipt: saved.body });
  assert.equal((await requestLegacy(witnessPath)).body.context.activeRevision, 2);
  const missing = await requestLegacy(originalRoot); assert.equal(missing.status, 403); assert.equal(missing.body.error.code, "INSTALLATION_SCOPE_REQUIRED");
  const wrongNative = new ProductClient(x.lab.base); wrongNative.cookie = legacy.cookie;
  assert.equal((await wrongNative.request(`/api/v1/app/operations${originalPath}`)).status, 401);
  const wrongLegacy = await LabClient.create(x.lab.base); wrongLegacy.cookie = x.client.cookie;
  assert.equal((await wrongLegacy.request(originalPath)).status, 401);
  const separateNative = await x.client.request(`/api/v1/app/operations${originalPath}`); assert.equal(separateNative.status, 403);
  const independent = await x.control(); assert.deepEqual(independent.effects, []); assert.deepEqual(independent.partyEffects, []);
  const evidence = join(".scratch/fields12/http", randomUUID()); await mkdir(evidence, { recursive: true });
  await writeFile(join(evidence, "legacy-original.json"), JSON.stringify({ nativeActorId: x.actorId, legacyActorId: actorId, request, saved, recovered, repeated, witness, hidden, restored, missing, separateNative, effects: independent.effects, partyEffects: independent.partyEffects }, null, 2) + "\n");
  console.log(JSON.stringify({ evidence, originalRelease: 1, currentRelease: 2, originalContribution: 1, effects: [], partyEffects: [] }));
});

test("Native Fields local original and ordered stream survive forced restart", async t => {
  const children = new Set<ChildProcess>(), facts: Record<string, unknown>[] = [], evidence = join(".scratch/fields12/http", randomUUID());
  await mkdir(evidence, { recursive: true });
  const record = async (fact: Record<string, unknown>) => { facts.push(fact); await writeFile(join(evidence, `phase-${String(facts.length).padStart(2, "0")}.json`), JSON.stringify(fact, null, 2) + "\n"); };
  t.after(async () => { for (const child of children) { await stopSchemaChild(child, "SIGKILL"); await record({ phase: "observed-child-disposal", pid: child.pid, exitCode: child.exitCode, signal: child.signalCode }); } });
  const x = await nativeCustomerSchemaFixture(t);
  const rights = ["read", "write"].map(right => `customer.local-restart.${right}`);
  for (const id of rights) assert.equal((await x.client.request(`${x.root}/registry`, { id, label: id }, { headers: x.headers })).status, 201);
  const namespace = `custom.${x.tenantId}`, field: FieldDefinition = { fieldId: `${namespace}.flightLeg.memo`, namespace, tenantId: x.tenantId, entityKind: "flightLeg", definitionRevision: 1,
    label: "Retained local memo", meaning: "A local synthetic note through a service process restart", owner: "local", localScope: "tenant", type: { kind: "text", minLength: 0, maxLength: 256 }, nullable: true,
    applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [rights[0]!], write: [rights[1]!], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" };
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: x.tenantId, bundleId: "local-restart", revision: 1, fields: [field], forms: [], layouts: [], packs: [], mappings: [] });
  assert.equal((await x.client.request(`${x.root}/publish`, { expectedActiveRevision: 0, bundle }, { headers: x.headers })).status, 201);
  assert.equal((await x.client.request(`${x.root}/grants`, { actorId: x.actorId, permissions: ["schema.preview", ...rights], airlines: ["LAB"], stations: ["JFK"] }, { headers: x.headers })).status, 201);
  const params = new URLSearchParams({ namespace: x.profile.namespace }), selected = (route: string) => `${x.root}/${route}?${params}`;
  const context = customerSchemaContextSchema.parse((await x.client.request(selected("context"))).body);
  const query = { contractVersion: 1, kind: "flightLeg", fields: { required: [field.fieldId], optional: [] }, filters: [], sorts: [], limit: 25, reader: { versions: [1], features: [] } };
  const row = customerProjectionSchema.parse((await x.client.request(selected("query"), query, { headers: x.headers })).body).records[0]!; assert.ok(row);
  const request = { operationId: randomUUID(), entity: { tenantId: row.record.tenantId, namespace: row.record.namespace, kind: row.record.kind, id: row.record.id },
    scope: { tenantId: x.tenantId, installationId: context.installation.id, environment: context.installation.environment }, schemaRevision: 1, expectedContributionRevision: 0,
    changes: [{ fieldId: field.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value: "Original local note" } } }] };
  const saved = await x.client.request(selected("edits"), request, { headers: x.headers }); assert.equal(saved.status, 201); assert.equal(saved.body.contributionRevision, 1);
  const originalPath = `/api/v1/app/operations/originals/customer-fields/workspaces/${x.workspaceId}/operations/${request.operationId}?${params}`;
  const stream = async (lastId?: string) => {
    const abort = new AbortController(); t.after(async () => { abort.abort(); });
    const response = await fetch(`${x.client.base}${selected("events")}&${new URLSearchParams({ fields: field.fieldId })}`, { headers: { Cookie: x.client.cookie, ...(lastId ? { "Last-Event-ID": lastId } : {}) }, signal: abort.signal });
    assert.equal(response.status, 200); assert.ok(response.body);
    const reader = response.body.getReader(), decoder = new TextDecoder(); let buffered = "";
    const frame = async () => {
      for (;;) {
        const boundary = buffered.indexOf("\n\n");
        if (boundary >= 0) { const raw = buffered.slice(0, boundary); buffered = buffered.slice(boundary + 2); if (raw.startsWith(":")) continue; return raw; }
        const chunk = await reader.read(); if (chunk.done) return "closed"; buffered += decoder.decode(chunk.value, { stream: true });
      }
    };
    return { frame, abort };
  };
  const decode = (raw: string) => customerProjectionSchema.parse(JSON.parse(raw.split("\n").find(line => line.startsWith("data: "))!.slice(6)));
  const initialStream = await stream(), initial = await initialStream.frame(); assert.match(initial, /event: snapshot/);
  const initialProjection = decode(initial); assert.deepEqual(initialProjection.records.find(value => value.record.id === row.record.id)?.fields[0]?.value, { state: "known", value: { type: "text", value: "Original local note" } });
  await x.lab.stop(); const closed = await initialStream.frame(); assert.equal(closed, "closed");
  await record({ phase: "graceful-service-stop", initial, closed, originalRequest: request, receipt: saved.body });
  const launch = async () => {
    const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", childSource], { env: { ...process.env, SCHEMA_PROBE_DATABASE: x.lab.databasePath, SCHEMA_PROBE_PROFILES: JSON.stringify([x.profile]) }, stdio: ["ignore", "pipe", "pipe"] });
    children.add(child); let stdout = "", stderr = ""; child.stderr.on("data", data => { stderr += data; });
    const ready = await new Promise<{ base: string; pid: number }>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error(stderr || "Owned local-restart process did not become ready.")), 10000);
      child.once("exit", () => { clearTimeout(timer); reject(Error(stderr || "Owned local-restart process ended before readiness.")); });
      child.stdout.on("data", data => { stdout += data; for (const line of stdout.split("\n")) { try { const value = JSON.parse(line); if (typeof value.base !== "string" || value.pid !== child.pid) continue; clearTimeout(timer); resolve(value); break; } catch {} } });
    });
    x.client.base = ready.base; await record({ phase: "owned-child-ready", ...ready, temporaryStore: x.lab.databasePath }); return child;
  };
  const first = await launch(), recovered = await x.client.request(originalPath); assert.equal(recovered.status, 200); assert.deepEqual(recovered.body, { actorId: x.actorId, request, receipt: saved.body });
  const repeated = await x.client.request(selected("edits"), request, { headers: x.headers }); assert.equal(repeated.status, 201); assert.deepEqual(repeated.body, saved.body);
  const live = await stream(initialProjection.cursor), current = await live.frame();
  await record({ phase: "graceful-restart-registration", requestedLastEventId: initialProjection.cursor, current, recovered, repeated });
  assert.match(current, /event: (snapshot|replacement)/); assert.equal(decode(current).schemaRevision, 1);
  const resumedOriginal = decode(current).records.find(value => value.record.id === row.record.id); assert.deepEqual(resumedOriginal?.record, row.record);
  assert.equal(resumedOriginal?.contributionRevisions?.tenant, 1); assert.deepEqual(resumedOriginal?.fields[0]?.value, { state: "known", value: { type: "text", value: "Original local note" } });
  const second = { ...request, operationId: randomUUID(), expectedContributionRevision: 1, changes: [{ fieldId: field.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value: "Current local note" } } }] };
  const secondSave = await x.client.request(selected("edits"), second, { headers: x.headers }); assert.equal(secondSave.status, 201); assert.equal(secondSave.body.contributionRevision, 2);
  const replacement = await live.frame(); assert.match(replacement, /event: replacement/); assert.deepEqual(decode(replacement).records.find(value => value.record.id === row.record.id)?.fields[0]?.value, { state: "known", value: { type: "text", value: "Current local note" } });
  await stopSchemaChild(first, "SIGKILL"); assert.equal(first.signalCode, "SIGKILL");
  await record({ phase: "owned-child-forced-stop", pid: first.pid, signal: first.signalCode, current, replacement, recovered, repeated });
  const next = await launch(), after = await x.client.request(originalPath); assert.equal(after.status, 200); assert.deepEqual(after.body, recovered.body);
  const resumed = await stream(initialProjection.cursor), resumedFrame = await resumed.frame(); assert.match(resumedFrame, /event: replacement/);
  const resumedCurrent = decode(resumedFrame).records.find(value => value.record.id === row.record.id);
  assert.deepEqual(resumedCurrent?.record, row.record); assert.equal(decode(resumedFrame).schemaRevision, 1); assert.equal(resumedCurrent?.contributionRevisions?.tenant, 2);
  assert.deepEqual(resumedCurrent?.fields[0]?.value, { state: "known", value: { type: "text", value: "Current local note" } });
  resumed.abort.abort(); live.abort.abort(); await stopSchemaChild(next, "SIGTERM"); assert.equal(next.exitCode, 0);
  const independent = await x.control(); assert.deepEqual(independent.effects, []); assert.deepEqual(independent.partyEffects, []);
  await record({ phase: "owned-child-graceful-stop", pid: next.pid, exitCode: next.exitCode, after, requestedLastEventId: initialProjection.cursor, resumedFrame, effects: independent.effects, partyEffects: independent.partyEffects });
  await writeFile(join(evidence, "local-restart-stream.json"), JSON.stringify(facts, null, 2) + "\n");
  console.log(JSON.stringify({ evidence, gracefulClosure: true, forced: true, originalContribution: 1, currentContribution: 2, effects: [], partyEffects: [] }));
});

test("Native Fields separate local contribution scopes and target withdrawal retain policy", async t => {
  const x = await nativeCustomerSchemaFixture(t, { memberAdministrator: true }); assert.ok(x.member);
  const read = "customer.scope.read", write = "customer.scope.write", retainedRead = "customer.scope.retained.read";
  for (const id of [read, write, retainedRead]) assert.equal((await x.client.request(`${x.root}/registry`, { id, label: id }, { headers: x.headers })).status, 201);
  const namespace = `custom.${x.tenantId}`;
  const field = (key: string, localScope: "tenant" | "workspace", type: FieldType): FieldDefinition => ({ fieldId: `${namespace}.flightLeg.${key}`, namespace, tenantId: x.tenantId, entityKind: "flightLeg", definitionRevision: 1, label: key, meaning: `Synthetic declared ${localScope} ${key}`, owner: "local", localScope, type, nullable: true,
    applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [read], write: [write], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" });
  const tenantMemo = field("tenant-memo", "tenant", { kind: "text", minLength: 0, maxLength: 256 }), workspaceMemo = field("workspace-memo", "workspace", { kind: "text", minLength: 0, maxLength: 256 }), owner = field("tenant-owner", "tenant", { kind: "reference", targetKinds: ["staffActor"], namespace: "tenant-staff", cardinality: "one", lifecycle: "unavailable-on-missing" });
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: x.tenantId, bundleId: "native-local-scopes", revision: 1, fields: [tenantMemo, workspaceMemo, owner],
    forms: [{ formId: "mixed-scopes", entityKind: "flightLeg", label: "Scoped desk handoff", fieldIds: [tenantMemo.fieldId, workspaceMemo.fieldId], requiredFieldIds: [workspaceMemo.fieldId] }, { formId: "owner-handoff", entityKind: "flightLeg", label: "Owner handoff", fieldIds: [tenantMemo.fieldId, owner.fieldId], requiredFieldIds: [owner.fieldId] }], layouts: [], mappings: [], packs: [] });
  const mixedPublication = await x.client.request(`${x.root}/publish`, { expectedActiveRevision: 0, bundle }, { headers: x.headers }); assert.equal(mixedPublication.status, 422); assert.equal(mixedPublication.body.error.code, "CAPTURE_SCOPE_MIXED");
  const lawfulBundle = schemaBundleSchema.parse({ ...bundle, forms: [bundle.forms[1]] });
  assert.equal((await x.client.request(`${x.root}/publish`, { expectedActiveRevision: 0, bundle: lawfulBundle }, { headers: x.headers })).status, 201);
  const grant = (permissions: string[]) => x.client.request(`${x.root}/grants`, { actorId: x.actorId, permissions, airlines: ["LAB"], stations: ["JFK"] }, { headers: x.headers });
  const permissions = ["schema.preview", "staff.reference.read", read, write]; assert.equal((await grant(permissions)).status, 201);
  const params = new URLSearchParams({ namespace: x.profile.namespace }), selected = (route: string) => `${x.root}/${route}?${params}`;
  const context = customerSchemaContextSchema.parse((await x.client.request(selected("context"))).body), query = { contractVersion: 1, kind: "flightLeg", fields: { required: bundle.fields.map(field => field.fieldId), optional: [] }, filters: [], sorts: [], limit: 25, reader: { versions: [1], features: [] } };
  const currentReply = await x.client.request(selected("query"), query, { headers: x.headers }); assert.equal(currentReply.status, 200); const row = customerProjectionSchema.parse(currentReply.body).records[0]; assert.ok(row);
  const request = (changes: LocalChange[], localScope: "tenant" | "workspace", expectedContributionRevision: number, formId?: string): LocalEditRequest => ({ operationId: randomUUID(), entity: { tenantId: row.record.tenantId, namespace: row.record.namespace, kind: row.record.kind, id: row.record.id },
    scope: { tenantId: x.tenantId, installationId: context.installation.id, environment: context.installation.environment, ...(localScope === "workspace" ? { workspaceId: x.workspaceId } : {}) }, schemaRevision: 1, expectedContributionRevision, changes, ...(formId ? { formId } : {}) });
  const memoChange = (definition: FieldDefinition, value: string): LocalChange => ({ fieldId: definition.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value } } });
  const incompleteBody = request([memoChange(tenantMemo, "Incomplete local form")], "tenant", 0, "owner-handoff"), incomplete = await x.client.request(selected("edits"), incompleteBody, { headers: x.headers });
  assert.equal(incomplete.status, 422); assert.equal(incomplete.body.error.code, "CAPTURE_INCOMPLETE");
  const ownerBody = request([{ fieldId: owner.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "reference", value: { tenantId: x.tenantId, namespace: "tenant-staff", kind: "staffActor", id: x.member.actorId } } } }], "tenant", 0);
  const savedOwner = await x.client.request(selected("edits"), ownerBody, { headers: x.headers }); assert.equal(savedOwner.status, 201); assert.equal(savedOwner.body.contributionRevision, 1);
  const wrongScope = await x.client.request(selected("edits"), request([memoChange(workspaceMemo, "Wrong scope")], "tenant", 1), { headers: x.headers }); assert.equal(wrongScope.status, 422); assert.equal(wrongScope.body.error.code, "LOCAL_SCOPE_MISMATCH");
  const workspaceBody = request([memoChange(workspaceMemo, "This workspace only")], "workspace", 0), workspaceSaved = await x.client.request(selected("edits"), workspaceBody, { headers: x.headers });
  assert.equal(workspaceSaved.status, 201); assert.equal(workspaceSaved.body.contributionRevision, 1); assert.equal(workspaceSaved.body.scope.workspaceId, x.workspaceId);
  const completedBody = request([memoChange(tenantMemo, "Shared tenant note")], "tenant", 1, "owner-handoff"), completed = await x.client.request(selected("edits"), completedBody, { headers: x.headers }); assert.equal(completed.status, 201); assert.equal(completed.body.contributionRevision, 2); assert.equal(completed.body.capture.status, "complete");
  const mixed = await x.client.request(selected("query"), query, { headers: x.headers }); assert.equal(mixed.status, 200); const after = customerProjectionSchema.parse(mixed.body).records.find(value => value.record.id === row.record.id); assert.ok(after);
  assert.deepEqual(after.contributionRevisions, { tenant: 2, workspace: 1 }); assert.equal(after.contributionRevision, 2);
  const aggregateConflict = await x.client.request(selected("edits"), request([memoChange(workspaceMemo, "Must not use aggregate revision")], "workspace", after.contributionRevision), { headers: x.headers }); assert.equal(aggregateConflict.status, 409); assert.equal(aggregateConflict.body.error.code, "EDIT_CONFLICT");
  assert.deepEqual((await x.client.request(selected("edits"), workspaceBody, { headers: x.headers })).body, workspaceSaved.body);
  const secondWorkspace = await x.client.request(`/api/v1/app/operations/platform/tenants/${x.tenantId}/workspaces`, { name: "Synthetic second contribution desk", mode: "connected", airlines: ["LAB"], stations: ["JFK"] }, { headers: x.headers }); assert.equal(secondWorkspace.status, 201);
  const secondRoot = `/api/v1/app/operations/platform/workspaces/${secondWorkspace.body.id}`;
  assert.equal((await x.client.request(`${secondRoot}/grants`, { actorId: x.actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] }, { headers: x.headers })).status, 201);
  const secondConnection = await x.client.request(`${secondRoot}/connections`, { profileId: x.profile.id }, { headers: x.headers }); assert.equal(secondConnection.status, 201);
  assert.equal((await x.client.request(`${secondRoot}/connections/${secondConnection.body.id}/sync`, {}, { headers: x.headers })).status, 200);
  assert.equal((await x.client.request(`${secondRoot}/connections/${secondConnection.body.id}/activate`, {}, { headers: x.headers })).status, 200);
  const sharedDenied = await x.client.request(`${secondRoot}/customer-schema/query?${params}`, { ...query, fields: { required: [tenantMemo.fieldId, workspaceMemo.fieldId], optional: [] } }, { headers: x.headers }); assert.equal(sharedDenied.status, 403); assert.equal(sharedDenied.body.error.code, "SCHEMA_PERMISSION_REQUIRED");
  assert.equal((await x.client.request(`${secondRoot}/customer-schema/grants?${params}`, { actorId: x.actorId, permissions: ["schema.preview", read], airlines: ["LAB"], stations: ["JFK"] }, { headers: x.headers })).status, 201);
  const shared = await x.client.request(`${secondRoot}/customer-schema/query?${params}`, { ...query, fields: { required: [tenantMemo.fieldId, workspaceMemo.fieldId], optional: [] } }, { headers: x.headers }); assert.equal(shared.status, 200);
  const otherRow = customerProjectionSchema.parse(shared.body).records.find(value => value.record.id === row.record.id); assert.ok(otherRow);
  assert.deepEqual(otherRow.contributionRevisions, { tenant: 2, workspace: 0 }); assert.deepEqual(otherRow.fields.map(entry => entry.value), [{ state: "known", value: { type: "text", value: "Shared tenant note" } }, { state: "unset" }]);
  const originalPath = `/api/v1/app/operations/originals/customer-fields/workspaces/${x.workspaceId}/operations/${ownerBody.operationId}?${params}`;
  const beforeTarget = await x.client.request(originalPath); assert.equal(beforeTarget.status, 200); assert.deepEqual(beforeTarget.body.request, ownerBody);
  assert.equal((await x.client.request(`${x.sourceRoot}/grants/${x.member.actorId}`, undefined, { method: "DELETE", headers: x.headers })).status, 200);
  const hiddenTarget = await x.client.request(originalPath); assert.equal(hiddenTarget.status, 422); assert.equal(hiddenTarget.body.error.code, "REFERENCE_UNAVAILABLE");
  const hiddenProjection = await x.client.request(selected("query"), query, { headers: x.headers }); assert.equal(hiddenProjection.status, 200); const hiddenRow = customerProjectionSchema.parse(hiddenProjection.body).records.find(value => value.record.id === row.record.id); assert.ok(hiddenRow);
  assert.deepEqual(hiddenRow.fields.find(entry => entry.fieldId === owner.fieldId)?.value, { state: "unavailable", reason: "target-unavailable" }); assert.equal(hiddenRow.fields.find(entry => entry.fieldId === owner.fieldId)?.targetLabel, undefined);
  assert.equal((await x.client.request(`${x.sourceRoot}/grants`, { actorId: x.member.actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] }, { headers: x.headers })).status, 201);
  const restoredTarget = await x.client.request(originalPath); assert.equal(restoredTarget.status, 200); assert.deepEqual(restoredTarget.body, beforeTarget.body);
  const retiredOwner: FieldDefinition = { ...owner, definitionRevision: 2, lifecycle: "retired", permissions: { ...owner.permissions, read: [retainedRead] } }, retired = schemaBundleSchema.parse({ ...lawfulBundle, revision: 2, fields: [tenantMemo, workspaceMemo, retiredOwner] });
  assert.equal((await x.client.request(`${x.root}/publish`, { expectedActiveRevision: 1, bundle: retired }, { headers: x.headers })).status, 201);
  const hiddenPolicy = await x.client.request(originalPath); assert.equal(hiddenPolicy.status, 404); assert.equal(hiddenPolicy.body.error.code, "RECEIPT_UNAVAILABLE");
  const hiddenCatalog = await x.client.request(selected("field-catalog")); assert.equal(hiddenCatalog.status, 200); const catalog = customerFieldCatalogSchema.parse(hiddenCatalog.body);
  assert.equal(catalog.fields.some(field => field.fieldId === owner.fieldId), false); assert.deepEqual(catalog.unavailableForms, [{ formId: "owner-handoff", entityKind: "flightLeg", label: "Owner handoff", code: "CAPTURE_UNAVAILABLE" }]);
  assert.equal((await grant([...permissions, retainedRead])).status, 201); const currentPolicy = await x.client.request(originalPath); assert.equal(currentPolicy.status, 200); assert.deepEqual(currentPolicy.body, beforeTarget.body);
  const removed = schemaBundleSchema.parse({ ...retired, revision: 3, fields: [tenantMemo, workspaceMemo], forms: [] });
  assert.equal((await x.client.request(`${x.root}/publish`, { expectedActiveRevision: 2, bundle: removed }, { headers: x.headers })).status, 201);
  const afterRemoval = await x.client.request(originalPath); assert.equal(afterRemoval.status, 200); assert.deepEqual(afterRemoval.body, beforeTarget.body);
  assert.equal((await grant(permissions)).status, 201); const removedPolicyHidden = await x.client.request(originalPath); assert.equal(removedPolicyHidden.status, 404); assert.equal(removedPolicyHidden.body.error.code, "RECEIPT_UNAVAILABLE");
  const independent = await x.control(); assert.deepEqual(independent.effects, []); assert.deepEqual(independent.partyEffects, []);
  const evidence = join(".scratch/fields12/http", randomUUID()); await mkdir(evidence, { recursive: true }); await writeFile(join(evidence, "local-scopes-target-policy.json"), JSON.stringify({ mixedPublication, ownerBody, savedOwner, incomplete, wrongScope, workspaceBody, workspaceSaved, completedBody, completed, mixed, aggregateConflict, sharedDenied, shared, beforeTarget, hiddenTarget, hiddenProjection, restoredTarget, hiddenPolicy, hiddenCatalog, currentPolicy, afterRemoval, removedPolicyHidden, effects: independent.effects, partyEffects: independent.partyEffects }, null, 2) + "\n");
  console.log(JSON.stringify({ evidence, tenantContribution: 2, workspaceContribution: 1, independentWorkspaceContribution: 0, originalRelease: 1, currentRelease: 3, targetHiddenRestored: true, effects: [], partyEffects: [] }));
});

test("Native Fields held local captures keep exact naming and current field authority", async t => {
  const gates = heldSchemaRollout(t), rollout = { ...gates.provider, async resolveBooleanEvaluation(...args: Parameters<typeof gates.provider.resolveBooleanEvaluation>) {
    return args[0] === "ui.client-naming" ? { value: true, reason: "STATIC" } : gates.provider.resolveBooleanEvaluation(...args);
  } };
  const x = await nativeCustomerSchemaFixture(t, { rollout });
  assert.equal((await x.client.request(`${x.sourceRoot}/grants`, { actorId: x.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] }, { headers: x.headers })).status, 201);
  const rights = ["read", "write"].map(right => `customer.capture.${right}`);
  for (const id of rights) assert.equal((await x.client.request(`${x.root}/registry`, { id, label: id }, { headers: x.headers })).status, 201);
  const namespace = `custom.${x.tenantId}`, field: FieldDefinition = { fieldId: `${namespace}.flightLeg.note`, namespace, tenantId: x.tenantId, entityKind: "flightLeg", definitionRevision: 1,
    label: "Capture attribution note", meaning: "Synthetic local coordination note", owner: "local", localScope: "tenant", type: { kind: "text", minLength: 0, maxLength: 256 }, nullable: true,
    applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [rights[0]!], write: [rights[1]!], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" };
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: x.tenantId, bundleId: "native-local-attribution", revision: 1, fields: [field], forms: [], layouts: [], packs: [], mappings: [] });
  assert.equal((await x.client.request(`${x.root}/publish`, { expectedActiveRevision: 0, bundle }, { headers: x.headers })).status, 201);
  const grant = (permissions: string[]) => x.client.request(`${x.root}/grants`, { actorId: x.actorId, permissions, airlines: ["LAB"], stations: ["JFK"] }, { headers: x.headers });
  assert.equal((await grant(["schema.preview", ...rights])).status, 201);
  const params = new URLSearchParams({ namespace: x.profile.namespace }), selected = (route: string) => `${x.root}/${route}?${params}`;
  const query = { contractVersion: 1, kind: "flightLeg", fields: { required: [field.fieldId], optional: [] }, filters: [], sorts: [], limit: 25, reader: { versions: [1], features: [] } };
  const context = customerSchemaContextSchema.parse((await x.client.request(selected("context"))).body), before = await x.client.request(selected("query"), query, { headers: x.headers }); assert.equal(before.status, 200);
  const row = customerProjectionSchema.parse(before.body).records[0]!; assert.ok(row);
  const request: LocalEditRequest = { operationId: randomUUID(), entity: { tenantId: row.record.tenantId, namespace: row.record.namespace, kind: row.record.kind, id: row.record.id },
    scope: { tenantId: x.tenantId, installationId: context.installation.id, environment: context.installation.environment }, schemaRevision: 1, expectedContributionRevision: 0,
    changes: [{ fieldId: field.fieldId, definitionRevision: 1, op: "set", value: { state: "known", value: { type: "text", value: "Original local intent" } } }] };
  const namingRoot = `${x.sourceRoot}/client-naming`, unnamed = await x.client.request(`${namingRoot}/current`); assert.equal(unnamed.status, 200); assert.equal(unnamed.body.state, "unnamed");
  const profileReply = await x.client.request(`${namingRoot}/profiles`, { operationId: randomUUID(), kind: "portable", friendlyLabel: "Synthetic captured client", stations: ["JFK"] }, { headers: x.headers }); assert.equal(profileReply.status, 201, JSON.stringify(profileReply.body));
  const profile = profileReply.body.value, linked = await x.client.request(`${namingRoot}/associations`, { operationId: randomUUID(), profileId: profile.id, station: "JFK", expectedBrowserRevision: unnamed.body.reference.bindingRevision }, { headers: x.headers }); assert.equal(linked.status, 201, JSON.stringify(linked.body));
  const firstNaming = { associationId: linked.body.value.associationId, captureReference: linked.body.value.captureReference }, firstHeaders = { ...x.headers, "X-Client-Association": firstNaming.associationId, "X-Client-Context": firstNaming.captureReference };
  const heldNaming = gates.afterBody(), pendingNaming = x.client.request(selected("edits"), request, { headers: firstHeaders }); await heldNaming.started;
  let changedNaming: Awaited<ReturnType<typeof x.client.request>>;
  try {
    const changedProfile = await x.client.request(`${namingRoot}/profiles/${profile.id}/update`, { operationId: randomUUID(), expectedRevision: 1, friendlyLabel: "Synthetic current client" }, { headers: x.headers }); assert.equal(changedProfile.status, 201);
    const replacedAssociation = await x.client.request(`${namingRoot}/associations`, { operationId: randomUUID(), profileId: profile.id, station: "JFK", associationId: firstNaming.associationId, expectedRevision: linked.body.value.revision, expectedBrowserRevision: linked.body.value.bindingRevision }, { headers: x.headers }); assert.equal(replacedAssociation.status, 201, JSON.stringify(replacedAssociation.body));
    changedNaming = await x.client.request(`${namingRoot}/current`); assert.equal(changedNaming.body.state, "named"); assert.equal(changedNaming.body.association.associationId, firstNaming.associationId); assert.notEqual(changedNaming.body.association.captureReference, firstNaming.captureReference);
  } finally { heldNaming.release(); }
  const namingDenied = await pendingNaming; assert.equal(namingDenied.status, 409, JSON.stringify(namingDenied.body)); assert.equal(namingDenied.body.error.code, "NAMING_CONTEXT_CHANGED");
  const originalPath = (operationId: string) => `/api/v1/app/operations/originals/customer-fields/workspaces/${x.workspaceId}/operations/${operationId}?${params}`;
  assert.equal((await x.client.request(originalPath(request.operationId))).status, 404);
  const missingCapture = await x.client.request(selected("edits"), { ...request, operationId: randomUUID() }, { headers: x.headers }); assert.equal(missingCapture.status, 409); assert.equal(missingCapture.body.error.code, "CLIENT_CONTEXT_REQUIRED");
  const currentNaming = { associationId: changedNaming.body.association.associationId, captureReference: changedNaming.body.association.captureReference }, currentHeaders = { ...x.headers, "X-Client-Association": currentNaming.associationId, "X-Client-Context": currentNaming.captureReference };
  const authorityBody = { ...request, operationId: randomUUID() }, heldAuthority = gates.afterBody(), pendingAuthority = x.client.request(selected("edits"), authorityBody, { headers: currentHeaders }); await heldAuthority.started;
  try { assert.equal((await grant(["schema.preview", rights[0]!])).status, 201); } finally { heldAuthority.release(); }
  const authorityDenied = await pendingAuthority; assert.equal(authorityDenied.status, 409, JSON.stringify(authorityDenied.body)); assert.equal(authorityDenied.body.error.code, "VIEW_REPLACEMENT_REQUIRED"); assert.equal((await x.client.request(originalPath(authorityBody.operationId))).status, 404);
  const unchanged = await x.client.request(selected("query"), query, { headers: x.headers }); assert.equal(unchanged.status, 200); assert.deepEqual(unchanged.body.records[0].fields[0].value, { state: "unset" }); assert.equal(unchanged.body.records[0].contributionRevisions.tenant, 0);
  assert.equal((await grant(["schema.preview", ...rights])).status, 201);
  const savedBody = { ...request, operationId: randomUUID() }, saved = await x.client.request(selected("edits"), savedBody, { headers: currentHeaders }); assert.equal(saved.status, 201, JSON.stringify(saved.body)); assert.equal(saved.body.contributionRevision, 1);
  const attribution = await x.client.request(selected(`receipts/${savedBody.operationId}/client-attribution`)); assert.equal(attribution.status, 200);
  assert.deepEqual(attribution.body, { contractVersion: 1, operationId: savedBody.operationId, tenantId: x.tenantId, workspaceId: x.workspaceId, actorId: x.actorId,
    clientAttribution: { tenantId: x.tenantId, profileId: profile.id, kind: "portable", code: profile.code, friendlyLabel: "Synthetic current client", associationId: currentNaming.associationId, associationRevision: changedNaming.body.association.revision, station: "JFK" } });
  assert.equal((await x.client.request(`${namingRoot}/profiles/${profile.id}/retire`, { operationId: randomUUID(), expectedRevision: 2 }, { headers: x.headers })).status, 201);
  assert.equal((await x.client.request(`${namingRoot}/current`)).body.state, "unavailable");
  const replay = await x.client.request(selected("edits"), savedBody, { headers: currentHeaders }); assert.equal(replay.status, 201); assert.deepEqual(replay.body, saved.body);
  const recovered = await x.client.request(originalPath(savedBody.operationId)); assert.equal(recovered.status, 200); assert.deepEqual(recovered.body, { actorId: x.actorId, request: savedBody, receipt: saved.body });
  assert.deepEqual((await x.client.request(selected(`receipts/${savedBody.operationId}/client-attribution`))).body, attribution.body);
  const freshDenied = await x.client.request(selected("edits"), { ...savedBody, operationId: randomUUID(), expectedContributionRevision: 1 }, { headers: currentHeaders }); assert.equal(freshDenied.status, 409);
  const current = await x.client.request(selected("query"), query, { headers: x.headers }); assert.equal(current.status, 200); assert.equal(current.body.records[0].contributionRevisions.tenant, 1); assert.deepEqual(current.body.records[0].fields[0].value, { state: "known", value: { type: "text", value: "Original local intent" } });
  const database = new DatabaseSync(x.lab.databasePath, { readOnly: true });
  let records;
  try { records = { receipts: database.prepare("SELECT COUNT(*) AS n FROM customer_edit_receipts").get()!.n, attributions: database.prepare("SELECT COUNT(*) AS n FROM operational_client_attribution WHERE kind='customer-edit'").get()!.n }; assert.deepEqual(records, { receipts: 1, attributions: 1 }); }
  finally { database.close(); }
  const independent = await x.control(); assert.deepEqual(independent.effects, []); assert.deepEqual(independent.partyEffects, []);
  const evidence = join(".scratch/fields12/http", randomUUID()); await mkdir(evidence, { recursive: true }); await writeFile(join(evidence, "held-local-attribution.json"), JSON.stringify({ request, firstNaming, currentNaming, namingDenied, authorityBody, authorityDenied, missingCapture, unchanged, savedBody, saved, attribution, recovered, replay, freshDenied, current, records, effects: independent.effects, partyEffects: independent.partyEffects }, null, 2) + "\n");
  console.log(JSON.stringify({ evidence, namingCaptureChanged: true, fieldAuthorityChanged: true, originalContribution: 1, receipts: 1, attributions: 1, effects: [], partyEffects: [] }));
});

test("Native schema administration discovers its exact installation without preview authority", async (t) => {
  const x = await nativeCustomerSchemaFixture(t);
  const response = await x.client.request(`${x.root}/context`);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const context = customerSchemaContextSchema.parse(response.body);
  assert.equal(context.canAdmin, true);
  assert.equal(context.canOperate, false);
  assert.equal(context.installation.namespace, x.profile.namespace);
  assert.equal(context.installation.environment, "controlled");
  assert.deepEqual(context.permissions, []);
  assert.equal(context.synthetic, undefined);
  const registry = await x.client.request(`${x.root}/registry`);
  assert.equal(registry.status, 200, JSON.stringify(registry.body));
  assert.equal(customerRegistrySchema.parse(registry.body).activeRevision, 0);
  const preview = await x.client.request(`${x.root}/preview`, {}, { headers: x.headers });
  assert.equal(preview.status, 403, JSON.stringify(preview.body));
  assert.equal(preview.body.error.code, "SCHEMA_PERMISSION_REQUIRED");
  assert.deepEqual((await x.control()).effects, []);
});

test("Native schema writes recheck the exact admitted device and workspace authority after the body", async (t) => {
  const rollout = heldSchemaRollout(t);
  const x = await nativeCustomerSchemaFixture(t, { rollout: rollout.provider });
  const second = new ProductClient(x.lab.base);
  assert.equal((await second.login()).status, 200);
  const secondHeaders = { "X-CSRF-Token": (await second.session()).body.csrfToken };
  const held = rollout.afterBody();
  const writing = x.client.request(`${x.root}/registry`, { id: "customer.revoked-device.read", label: "Must not be registered by the revoked original device" }, { headers: x.headers });
  await held.started;
  assert.equal((await x.client.request("/api/auth/sign-out", {})).status, 200);
  held.release();
  const revoked = await writing;
  assert.equal(revoked.status, 401, JSON.stringify(revoked.body));
  const registry = await second.request(`${x.root}/registry`);
  assert.equal(registry.status, 200);
  assert.equal(registry.body.permissions.some((permission: { id: string }) => permission.id === "customer.revoked-device.read"), false);
  const grantHeld = rollout.afterBody();
  const losingAuthority = second.request(`${x.root}/registry`, { id: "customer.revoked-role.read", label: "Must not be registered after authority narrows" }, { headers: secondHeaders });
  await grantHeld.started;
  const narrowed = await second.request(`${x.sourceRoot}/grants`, { actorId: x.actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] }, { headers: secondHeaders });
  assert.equal(narrowed.status, 201, JSON.stringify(narrowed.body));
  grantHeld.release();
  const denied = await losingAuthority;
  assert.equal(denied.status, 409, JSON.stringify(denied.body));
  // Tenant administration remains independent of the changed workspace role.
  assert.equal((await second.request(`${x.root}/context`)).body.canAdmin, true);
  const narrowedRegistry = await second.request(`${x.root}/registry`);
  assert.equal(narrowedRegistry.status, 200);
  assert.equal(narrowedRegistry.body.permissions.some((permission: { id: string }) => permission.id === "customer.revoked-role.read"), false);
  assert.equal((await second.request(`${x.sourceRoot}/grants`, { actorId: x.actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] }, { headers: secondHeaders })).status, 201);
  const restored = await second.request(`${x.root}/registry`);
  assert.equal(restored.status, 200);
  assert.equal(restored.body.permissions.some((permission: { id: string }) => permission.id === "customer.revoked-role.read"), false);
  assert.deepEqual((await x.control()).effects, []);
});

test("Native context revision distinguishes a narrowed installation grant with equal permissions", async (t) => {
  const x = await nativeCustomerSchemaFixture(t, { stations: ["JFK", "BOS"] });
  const permissions = ["schema.preview"];
  const grant = (stations: string[]) => x.client.request(`${x.root}/grants`, { actorId: x.actorId, permissions, airlines: ["LAB"], stations }, { headers: x.headers });
  const broad = await grant(["JFK", "BOS"]);
  assert.equal(broad.status, 201, JSON.stringify(broad.body));
  const first = await x.client.request(`${x.root}/context`);
  assert.equal(first.status, 200);
  const narrow = await grant(["JFK"]);
  assert.equal(narrow.status, 201, JSON.stringify(narrow.body));
  const second = await x.client.request(`${x.root}/context`);
  assert.equal(second.status, 200);
  assert.deepEqual(first.body.permissions, second.body.permissions);
  assert.deepEqual(first.body.installation, second.body.installation);
  assert.notEqual(first.body.permissionRevision, second.body.permissionRevision, "Equal permission names cannot make a held broad-scope preview look current.");
  assert.equal(first.body.permissionRevision, broad.body.version);
  assert.equal(second.body.permissionRevision, narrow.body.version);
  assert.equal(second.body.sourceGeneration, x.snapshot.generation);
  assert.deepEqual((await x.control()).effects, []);
});

test("Native schema duty loss fences held metadata and writes independently of explicit preview rights", async (t) => {
  const rollout = heldSchemaRollout(t);
  const x = await nativeCustomerSchemaFixture(t, { rollout: rollout.provider, memberAdministrator: true });
  assert.ok(x.member);
  const member = x.member, protectedLabel = "Private installation field meaning";
  for (const right of ["read", "write"]) {
    const registered = await x.client.request(`${x.root}/registry`, { id: `customer.private.${right}`, label: `Private installation field ${right}` }, { headers: x.headers });
    assert.equal(registered.status, 201, JSON.stringify(registered.body));
  }
  const namespace = `custom.${x.tenantId}`;
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, bundleId: "native-current-administration", tenantId: x.tenantId, revision: 1,
    fields: [{ fieldId: `${namespace}.flightLeg.private`, namespace, tenantId: x.tenantId, entityKind: "flightLeg", definitionRevision: 1,
      label: protectedLabel, meaning: "Synthetic meaning visible only with current metadata or explicit field rights", owner: "local", localScope: "tenant", type: { kind: "text", minLength: 0, maxLength: 256 }, nullable: true,
      applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: ["customer.private.read"], write: ["customer.private.write"], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" }],
    forms: [], layouts: [], packs: [], mappings: [] });
  const publication = await x.client.request(`${x.root}/publish`, { expectedActiveRevision: 0, bundle }, { headers: x.headers });
  assert.equal(publication.status, 201, JSON.stringify(publication.body));
  const explicit = { actorId: member.actorId, permissions: ["schema.preview", "customer.private.read"], airlines: ["LAB"], stations: ["JFK"] };
  assert.equal((await x.client.request(`${x.root}/grants`, explicit, { headers: x.headers })).status, 201);
  const role = (value: "administrator" | "observer") => x.client.request(`${x.sourceRoot}/grants`, { actorId: member.actorId, role: value, airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] }, { headers: x.headers });
  const entries = [
    { route: "registry", input: undefined }, { route: "grants", input: undefined },
    { route: "registry", input: { id: "customer.withdrawn.read", label: "A withdrawn administrator must not register this" } },
    { route: "grants", input: { ...explicit, permissions: [] } },
    { route: "preview", input: { bundle: { ...bundle, revision: 2 } } },
    { route: "publish", input: { expectedActiveRevision: 1, bundle: { ...bundle, revision: 2 } } },
  ];
  for (const entry of entries) {
    assert.equal((await role("administrator")).status, 201);
    assert.equal((await member.client.request(`${x.root}/context`)).body.canAdmin, true);
    const held = rollout.afterBody();
    const pending = member.client.request(`${x.root}/${entry.route}`, entry.input, { headers: member.headers });
    await held.started;
    try { assert.equal((await role("observer")).status, 201); }
    finally { held.release(); }
    const denied = await pending;
    assert.equal(denied.status, 409, JSON.stringify({ route: entry.route, response: denied.body }));
    assert.equal(JSON.stringify(denied.body).includes(protectedLabel), false);
    const current = await member.client.request(`${x.root}/context`);
    assert.equal(current.status, 200);
    assert.equal(current.body.canAdmin, false);
    assert.deepEqual(current.body.permissions, explicit.permissions);
    assert.equal((await member.client.request(`${x.root}/registry`)).status, 403);
    assert.equal((await member.client.request(`${x.root}/grants`)).status, 403);
    assert.equal((await member.client.request(`${x.root}/preview`, { bundle }, { headers: member.headers })).status, 403);
    const authorizedData = await member.client.request(`${x.root}/preview`, {}, { headers: member.headers });
    assert.equal(authorizedData.status, 200);
    assert.equal(authorizedData.body.fields[0]?.label, protectedLabel, "Separate explicit field rights still govern a data preview; they do not restore metadata duty.");
    const registry = customerRegistrySchema.parse((await x.client.request(`${x.root}/registry`)).body);
    assert.equal(registry.activeRevision, 1);
    assert.deepEqual(registry.bundle, bundle);
    assert.equal(registry.permissions.some(right => right.id === "customer.withdrawn.read"), false);
    const grants = (await x.client.request(`${x.root}/grants`)).body.grants;
    assert.deepEqual(grants, [{ ...explicit, version: 1, revoked: 0 }]);
  }
  const independent = await x.control();
  assert.deepEqual(independent.effects, []); assert.deepEqual(independent.partyEffects, []);
});

test("Native schema publication retains nine bounded types and expected-active immutable releases", async (t) => {
  const x = await nativeCustomerSchemaFixture(t);
  const rights = ["read", "write", "search", "export", "ai"].map(right => `customer.fields.${right}`);
  for (const id of rights) {
    const registered = await x.client.request(`${x.root}/registry`, { id, label: id }, { headers: x.headers });
    assert.equal(registered.status, 201, JSON.stringify(registered.body));
  }
  const types: FieldType[] = [
    { kind: "text", minLength: 0, maxLength: 256 }, { kind: "boolean" },
    { kind: "integer", minimum: -1000000, maximum: 1000000 }, { kind: "decimal", precision: 30, scale: 6 },
    { kind: "measurement", precision: 18, scale: 6, unit: "kg", conversion: "none", rounding: "reject" },
    { kind: "date" }, { kind: "instant", precision: "millisecond" }, { kind: "enum", values: ["standard", "priority"] },
    { kind: "reference", targetKinds: ["staffActor"], namespace: "tenant-staff", cardinality: "one", lifecycle: "unavailable-on-missing" },
  ];
  const namespace = `custom.${x.tenantId}`;
  const fields: FieldDefinition[] = types.map(type => ({
    fieldId: `${namespace}.flightLeg.${type.kind}`, namespace, tenantId: x.tenantId, entityKind: "flightLeg", definitionRevision: 1,
    label: `Synthetic ${type.kind}`, meaning: `Bounded synthetic ${type.kind} information`, owner: "local", localScope: "tenant", type, nullable: true,
    applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] },
    permissions: { read: [rights[0]!], write: [rights[1]!], search: [rights[2]!], export: [rights[3]!], ai: [rights[4]!] }, dependencies: [], lifecycle: "active",
  }));
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, bundleId: "native-bounded-fields", tenantId: x.tenantId, revision: 1, fields,
    forms: [{ formId: "flight-memo", entityKind: "flightLeg", label: "Synthetic flight memo", fieldIds: [fields[0]!.fieldId], requiredFieldIds: [fields[0]!.fieldId] }],
    layouts: [{ layoutId: "flight-details", entityKind: "flightLeg", label: "Synthetic flight details", fieldIds: fields.map(field => field.fieldId), placement: "details" }], packs: [], mappings: [] });
  assert.equal((await x.client.request(`${x.root}/drafts`, bundle, { headers: x.headers })).status, 201);
  assert.equal(customerRegistrySchema.parse((await x.client.request(`${x.root}/registry`)).body).activeRevision, 0);
  const publish = (value: unknown, expectedActiveRevision: number) => x.client.request(`${x.root}/publish`, { expectedActiveRevision, bundle: value }, { headers: x.headers });
  const publication = await publish(bundle, 0);
  assert.equal(publication.status, 201, JSON.stringify(publication.body));
  assert.equal(publication.body.schemaRevision, 1);
  assert.equal((await publish({ ...bundle, revision: 2 }, 0)).status, 409);
  const changedMeaning = { ...bundle, revision: 2, fields: [{ ...fields[0]!, definitionRevision: 2, meaning: "A different meaning under a retained identity" }, ...fields.slice(1)] };
  const invalid = await publish(changedMeaning, 1);
  assert.equal(invalid.status, 422);
  assert.equal(invalid.body.error.code, "FIELD_MEANING_IMMUTABLE");
  assert.deepEqual(customerRegistrySchema.parse((await x.client.request(`${x.root}/registry`)).body).bundle, bundle);
  assert.equal((await x.client.request(`${x.root}/preview`, {}, { headers: x.headers })).status, 403);
  const grant = async (permissions: string[]) => x.client.request(`${x.root}/grants`, { actorId: x.actorId, permissions, airlines: ["LAB"], stations: ["JFK"] }, { headers: x.headers });
  assert.equal((await grant(["schema.preview"])).status, 201);
  const hidden = customerProjectionSchema.parse((await x.client.request(`${x.root}/preview`, {}, { headers: x.headers })).body);
  assert.deepEqual(hidden.fields, []);
  assert.equal(JSON.stringify(hidden).includes(fields[0]!.fieldId), false);
  assert.equal((await grant(["schema.preview", rights[0]!])).status, 201);
  const preview = customerProjectionSchema.parse((await x.client.request(`${x.root}/preview`, {}, { headers: x.headers })).body);
  assert.deepEqual(preview.fields.map(field => field.type), types);
  assert.ok(preview.records.length > 0);
  assert.ok(preview.records.every(record => record.fields.every(field => field.value.state === "unset")));
  assert.equal(preview.forms[0]?.requiredFieldIds[0], fields[0]!.fieldId);
  assert.deepEqual((await x.control()).effects, []);
});


test("Native and Legacy schema effects retain independent credentials and current explicit authority", async t => {
  const x = await nativeCustomerSchemaFixture(t);
  const legacy = await LabClient.create(x.lab.base); await legacy.staff();
  const actorId = (await legacy.request("/session")).body.actorId;
  assert.notEqual(actorId, x.actorId);
  assert.equal((await x.client.request(`/api/v1/app/operations/platform/tenants/${x.tenantId}/memberships`, { actorId, role: "member" }, { headers: x.headers })).status, 201);
  const role = (role: "administrator" | "observer") => x.client.request(`${x.sourceRoot}/grants`, { actorId, role, airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] }, { headers: x.headers });
  assert.equal((await role("administrator")).status, 201);
  const root = `/platform/workspaces/${x.workspaceId}/customer-schema`;
  const request = async (route: string, input?: unknown, extra: RequestInit = {}) => {
    const result = await legacy.request(`${root}/${route}`, input, extra);
    await appendFile(join(x.evidence, "legacy-http.jsonl"), JSON.stringify({ realm: "legacy", method: extra?.method ?? (input === undefined ? "GET" : "POST"), path: `${root}/${route}`, submitted: input ?? null, status: result.status, returned: result.body }) + "\n");
    return result;
  };
  const context = await request("context");
  assert.equal(context.status, 200); assert.equal(context.body.canAdmin, true); assert.equal(context.body.canOperate, false);
  assert.deepEqual(context.body.permissions, []);
  assert.deepEqual(context.body.installation, (await x.client.request(`${x.root}/context`)).body.installation);
  assert.equal((await request("preview", {})).status, 403);
  for (const right of ["read", "write"]) assert.equal((await request("registry", { id: `customer.legacy.${right}`, label: `Legacy schema ${right}` })).status, 201);
  const namespace = `custom.${x.tenantId}`;
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: x.tenantId, bundleId: "independent-legacy-schema", revision: 1,
    fields: [{ fieldId: `${namespace}.flightLeg.legacy-memo`, namespace, tenantId: x.tenantId, entityKind: "flightLeg", definitionRevision: 1,
      label: "Legacy configured memo", meaning: "One bounded synthetic memo shared through the schema application", owner: "local", localScope: "tenant", type: { kind: "text", minLength: 0, maxLength: 256 }, nullable: true,
      applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: ["customer.legacy.read"], write: ["customer.legacy.write"], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" }], forms: [], layouts: [], packs: [], mappings: [] });
  assert.equal((await request("drafts", bundle)).status, 201);
  assert.equal((await x.client.request(`${x.root}/registry`)).body.activeRevision, 0);
  const original = { expectedActiveRevision: 0, bundle };
  const published = await request("publish", original);
  assert.equal(published.status, 201, JSON.stringify(published.body)); assert.equal(published.body.schemaRevision, 1);
  const registry = customerRegistrySchema.parse((await x.client.request(`${x.root}/registry`)).body);
  assert.equal(registry.activeRevision, 1); assert.deepEqual(registry.bundle, bundle);
  assert.equal((await request("publish", original)).status, 409);
  assert.equal((await x.client.request(`${x.root}/publish`, original, { headers: x.headers })).status, 409);
  const grant = { actorId, permissions: ["schema.preview", "customer.legacy.read"], airlines: ["LAB"], stations: ["JFK"] };
  assert.equal((await request("grants", grant)).status, 201);
  const preview = await request("preview", {});
  assert.equal(preview.status, 200);
  assert.deepEqual(customerProjectionSchema.parse(preview.body).fields, bundle.fields);
  assert.deepEqual((await x.client.request(`${x.root}/context`)).body.permissions, []);
  assert.equal((await x.client.request(`${x.root}/preview`, {}, { headers: x.headers })).status, 403);
  const wrongNative = new ProductClient(x.lab.base); wrongNative.cookie = legacy.cookie;
  assert.equal((await wrongNative.request(`${x.root}/context`)).status, 401);
  const wrongLegacy = await LabClient.create(x.lab.base); wrongLegacy.cookie = x.client.cookie;
  assert.equal((await wrongLegacy.request(`${root}/context`)).status, 401);
  const deniedRight = { id: "customer.denied-csrf.read", label: "Wrong device mutation headers must not register this" };
  assert.equal((await x.client.request(`${x.root}/registry`, deniedRight, { headers: { "X-CSRF-Token": "wrong-synthetic-csrf" } })).status, 403);
  assert.equal((await x.client.request(`${x.root}/registry`, deniedRight, { headers: { ...x.headers, Origin: "http://unapproved.example.invalid" } })).status, 403);
  assert.equal((await request("registry", deniedRight, { headers: { "X-CSRF-Token": "wrong-synthetic-csrf" } })).status, 403);
  assert.equal((await request(`grants/${actorId}`, undefined, { method: "DELETE" })).status, 200);
  assert.equal((await request("preview", {})).status, 403);
  const grants = (await x.client.request(`${x.root}/grants`)).body.grants;
  assert.deepEqual(grants, [{ ...grant, version: 2, revoked: 1 }]);
  assert.equal((await role("observer")).status, 201);
  assert.equal((await request("context")).body.canAdmin, false);
  assert.equal((await request("registry")).status, 403);
  assert.equal((await request("registry", deniedRight)).status, 403);
  const final = customerRegistrySchema.parse((await x.client.request(`${x.root}/registry`)).body);
  assert.equal(final.activeRevision, 1); assert.deepEqual(final.bundle, bundle);
  assert.equal(final.permissions.some(permission => permission.id === deniedRight.id), false);
  const independent = await x.control(); assert.deepEqual(independent.effects, []); assert.deepEqual(independent.partyEffects, []);
  console.log(JSON.stringify({ evidence: x.evidence, nativeActorId: x.actorId, legacyActorId: actorId, exactInstallation: final.installation, activeRevision: final.activeRevision, grants, effects: independent.effects, partyEffects: independent.partyEffects }));
});

const childSource = `
import {createService} from './apps/service/src/service.ts';
import {hashStaffPassword} from './apps/service/src/auth.ts';
import {testOrigin,testPassword} from './tests/api/helpers.ts';
import {productSecret} from './tests/support/product-identity.ts';
import {schemaRollout} from './tests/support/product-customer-schema-fixture.ts';
const app=await createService({databasePath:process.env.SCHEMA_PROBE_DATABASE,origin:testOrigin,staffPasswordHash:hashStaffPassword(testPassword),productIdentity:{secret:productSecret},integrationProfiles:JSON.parse(process.env.SCHEMA_PROBE_PROFILES),productPlatform:{rolloutProvider:schemaRollout},schedulerIntervalMs:100000});
app.server.listen(0,'127.0.0.1',()=>console.log(JSON.stringify({base:'http://127.0.0.1:'+app.server.address().port,pid:process.pid})));
process.once('SIGTERM',()=>{void app.close().then(()=>process.exit(0));});
`;
async function stopSchemaChild(child: ChildProcess, signal: NodeJS.Signals) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit"); child.kill(signal); await exited;
}

test("Native schema revisions explicit grants and attribution survive graceful and forced process restart", async t => {
  const children = new Set<ChildProcess>(), processEvidence: Record<string, unknown>[] = [];
  t.after(async () => { for (const child of children) await stopSchemaChild(child, "SIGKILL"); });
  const x = await nativeCustomerSchemaFixture(t);
  const namespace = `custom.${x.tenantId}`;
  for (const right of ["read", "write"]) assert.equal((await x.client.request(`${x.root}/registry`, { id: `customer.restart.${right}`, label: `Restart ${right}` }, { headers: x.headers })).status, 201);
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: x.tenantId, bundleId: "persistent-schema-publication", revision: 1,
    fields: [{ fieldId: `${namespace}.flightLeg.restart-memo`, namespace, tenantId: x.tenantId, entityKind: "flightLeg", definitionRevision: 1, label: "Persisted synthetic memo", meaning: "Stable configuration through service restarts", owner: "local", localScope: "tenant", type: { kind: "text", minLength: 0, maxLength: 256 }, nullable: true,
      applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: ["customer.restart.read"], write: ["customer.restart.write"], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" }], forms: [], layouts: [], packs: [], mappings: [] });
  assert.equal((await x.client.request(`${x.root}/drafts`, bundle, { headers: x.headers })).status, 201);
  const original = { expectedActiveRevision: 0, bundle };
  assert.equal((await x.client.request(`${x.root}/publish`, original, { headers: x.headers })).status, 201);
  const grant = { actorId: x.actorId, permissions: ["schema.preview", "customer.restart.read"], airlines: ["LAB"], stations: ["JFK"] };
  assert.equal((await x.client.request(`${x.root}/grants`, grant, { headers: x.headers })).status, 201);
  const installation = (await x.client.request(`${x.root}/context`)).body.installation;
  const check = async (label: string) => {
    const context = await x.client.request(`${x.root}/context`); assert.equal(context.status, 200);
    assert.deepEqual(context.body.installation, installation); assert.deepEqual(context.body.permissions, grant.permissions);
    assert.equal(context.body.permissionRevision, 1);
    const registryReply = await x.client.request(`${x.root}/registry`); assert.equal(registryReply.status, 200);
    const registry = customerRegistrySchema.parse(registryReply.body); assert.equal(registry.activeRevision, 1); assert.deepEqual(registry.bundle, bundle);
    const grants = await x.client.request(`${x.root}/grants`); assert.equal(grants.status, 200); assert.deepEqual(grants.body.grants, [{ ...grant, version: 1, revoked: 0 }]);
    const replay = await x.client.request(`${x.root}/publish`, original, { headers: x.headers }); assert.equal(replay.status, 409);
    const preview = await x.client.request(`${x.root}/preview`, {}, { headers: x.headers }); assert.equal(preview.status, 200); assert.deepEqual(preview.body.fields, bundle.fields);
    assert.equal((await x.client.request("/api/v1/platform/context")).status, 401);
    const independent = await x.control(); assert.deepEqual(independent.effects, []); assert.deepEqual(independent.partyEffects, []);
    processEvidence.push({ event: label, activeRevision: registry.activeRevision, installation, grants: grants.body.grants, effects: independent.effects, partyEffects: independent.partyEffects });
  };
  const audit = async (label: string) => {
    const database = new DatabaseSync(x.lab.databasePath, { readOnly: true });
    let rows;
    try { rows = database.prepare("SELECT tenant_id AS tenantId,installation_id AS installationId,actor_id AS actorId,action FROM customer_schema_audit WHERE tenant_id=? ORDER BY created,id").all(x.tenantId); }
    finally { database.close(); }
    assert.equal(rows.length, 5);
    assert.ok(rows.every(row => row.tenantId === x.tenantId && row.installationId === installation.id && row.actorId === x.actorId));
    assert.deepEqual(rows.map(row => row.action).sort(), ["permission.registered", "permission.registered", "schema.draft.saved", "schema.granted", "schema.published"].sort());
    processEvidence.push({ event: label, note: "Supplementary read-only attribution oracle on stopped, explicitly owned disposable fixture SQLite", rows });
  };
  await check("before-graceful-stop");
  await x.lab.stop(); await audit("gracefully-stopped-audit");
  x.client.base = await x.lab.start({ integrationProfiles: [x.profile], productPlatform: { rolloutProvider: schemaRollout } });
  await check("after-graceful-restart"); await x.lab.stop();
  const launch = async () => {
    const child = spawn(process.execPath, ["--import", "tsx", "--input-type=module", "-e", childSource], { env: { ...process.env, SCHEMA_PROBE_DATABASE: x.lab.databasePath, SCHEMA_PROBE_PROFILES: JSON.stringify([x.profile]) }, stdio: ["ignore", "pipe", "pipe"] });
    children.add(child); let stdout = "", stderr = "";
    child.stderr.on("data", data => { stderr += data; });
    const ready = await new Promise<{ base: string; pid: number }>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error(stderr || "Owned schema process did not start.")), 10000);
      child.once("exit", () => { clearTimeout(timer); reject(Error(stderr || "Owned schema process exited before readiness.")); });
      child.stdout.on("data", data => {
        stdout += data;
        for (const line of stdout.split("\n")) {
          try { const value = JSON.parse(line); if (!value.base || value.pid !== child.pid) continue; clearTimeout(timer); resolve(value); break; } catch {}
        }
      });
    });
    processEvidence.push({ event: "owned-child-ready", ...ready, temporaryStore: x.lab.databasePath });
    x.client.base = ready.base; return child;
  };
  const first = await launch(); await check("before-force-kill");
  await stopSchemaChild(first, "SIGKILL"); processEvidence.push({ event: "owned-child-stopped", pid: first.pid, signal: first.signalCode });
  await audit("force-stopped-audit");
  const recovered = await launch(); await check("after-forced-process-restart");
  await stopSchemaChild(recovered, "SIGTERM"); processEvidence.push({ event: "owned-child-gracefully-stopped", pid: recovered.pid, exitCode: recovered.exitCode });
  await audit("final-stopped-audit");
  await writeFile(join(x.evidence, "process-restart.json"), JSON.stringify(processEvidence, null, 2) + "\n");
  console.log(JSON.stringify({ evidence: x.evidence, graceful: true, forced: true, exactPublicationRevision: 1, exactGrantVersion: 1, installation, effects: [], partyEffects: [] }));
});

test('Native schema captured context fences every administration entrypoint after real source owner replacement', async t => {
  const rollout = heldSchemaRollout(t), x = await nativeCustomerSchemaFixture(t, { rollout: rollout.provider });
  for (const right of ['read', 'write']) assert.equal((await x.client.request(`${x.root}/registry`, { id: `customer.owner.${right}`, label: `Owner ${right}` }, { headers: x.headers })).status, 201);
  const namespace = `custom.${x.tenantId}`;
  const field = { fieldId: `${namespace}.flightLeg.original`, namespace, tenantId: x.tenantId, entityKind: 'flightLeg', definitionRevision: 1, label: 'Protected original owner metadata', meaning: 'Stable metadata across source owner transfer', owner: 'local', localScope: 'tenant', type: { kind: 'text', minLength: 0, maxLength: 256 }, nullable: true,
    applicability: { airlines: ['LAB'], stations: ['JFK'], workspaceIds: [] }, permissions: { read: ['customer.owner.read'], write: ['customer.owner.write'], search: [], export: [], ai: [] }, dependencies: [], lifecycle: 'active' };
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: x.tenantId, bundleId: 'captured-owner-release', revision: 1, fields: [field], forms: [], layouts: [], packs: [], mappings: [] });
  assert.equal((await x.client.request(`${x.root}/drafts`, bundle, { headers: x.headers })).status, 201);
  assert.equal((await x.client.request(`${x.root}/publish`, { expectedActiveRevision: 0, bundle }, { headers: x.headers })).status, 201);
  const grant = { actorId: x.actorId, permissions: ['schema.preview', 'customer.owner.read'], airlines: ['LAB'], stations: ['JFK'] };
  assert.equal((await x.client.request(`${x.root}/grants`, grant, { headers: x.headers })).status, 201);
  const candidate = await x.client.request(`${x.sourceRoot}/connections`, { profileId: x.profile.id }, { headers: x.headers }); assert.equal(candidate.status, 201);
  assert.equal((await x.client.request(`${x.sourceRoot}/connections/${candidate.body.id}/sync`, {}, { headers: x.headers })).status, 200);
  let nextOwner = candidate.body.id;
  const unpublished = schemaBundleSchema.parse({ ...bundle, revision: 2, fields: [...bundle.fields, { ...field, fieldId: `${namespace}.flightLeg.withheld`, label: 'Withheld new metadata' }] });
  const cases: { route: string; input?: unknown; method?: string }[] = [
    { route: 'context' }, { route: 'registry' }, { route: 'grants' },
    { route: 'registry', input: { id: 'customer.must-not-register.read', label: 'Must not be registered after owner changes' } },
    { route: 'grants', input: { ...grant, permissions: [] } },
    { route: `grants/${x.actorId}`, method: 'DELETE' },
    { route: 'drafts', input: unpublished }, { route: 'preview', input: { bundle } },
    { route: 'publish', input: { expectedActiveRevision: 1, bundle: unpublished } },
  ];
  const facts = [];
  for (const entry of cases) {
    const before = await x.client.request(`${x.root}/context`); assert.equal(before.status, 200);
    const snapshot = await x.client.request(`${x.sourceRoot}/snapshot`); assert.equal(snapshot.status, 200);
    const previousOwner = snapshot.body.bindings.find((binding: { capability: string; connectionId: string }) => binding.capability === 'flight.read').connectionId;
    const comparisonReply = await x.client.request(`${x.sourceRoot}/connections/${nextOwner}/comparison`); assert.equal(comparisonReply.status, 200);
    const review = sourceComparisonSchema.parse(comparisonReply.body);
    const held = rollout.afterBody();
    const request = x.client.request(`${x.root}/${entry.route}`, entry.input, { headers: x.headers, ...(entry.method ? { method: entry.method } : {}) });
    await held.started;
    let activated;
    try {
      activated = await x.client.request(`${x.sourceRoot}/connections/${nextOwner}/activate`, { capabilities: ['flight.read'], replace: true, reviewFingerprint: review.reviewFingerprint }, { headers: x.headers });
      assert.equal(activated.status, 200, JSON.stringify(activated.body));
      assert.equal(activated.body.snapshot.bindings.find((binding: { capability: string; connectionId: string }) => binding.capability === 'flight.read').connectionId, nextOwner);
    } finally { held.release(); }
    const result = await request;
    assert.equal(result.status, 409, JSON.stringify({ entry, result }));
    assert.equal(result.body.error.code, 'VIEW_REPLACEMENT_REQUIRED');
    assert.equal(JSON.stringify(result.body).includes(field.label), false);
    const current = await x.client.request(`${x.root}/context`); assert.equal(current.status, 200);
    assert.deepEqual(current.body.installation, before.body.installation); assert.ok(current.body.sourceGeneration > before.body.sourceGeneration);
    const registry = customerRegistrySchema.parse((await x.client.request(`${x.root}/registry`)).body);
    assert.equal(registry.activeRevision, 1); assert.deepEqual(registry.bundle, bundle);
    assert.equal(registry.permissions.some(right => right.id === 'customer.must-not-register.read'), false);
    assert.deepEqual((await x.client.request(`${x.root}/grants`)).body.grants, [{ ...grant, version: 1, revoked: 0 }]);
    const independent = await x.control(); assert.deepEqual(independent.effects, []); assert.deepEqual(independent.partyEffects, []);
    facts.push({ method: entry.method ?? (entry.input === undefined ? 'GET' : 'POST'), route: entry.route, originalGeneration: before.body.sourceGeneration, currentGeneration: current.body.sourceGeneration, previousOwner, newOwner: nextOwner, status: result.status, returned: result.body, installation: current.body.installation, activeRevision: registry.activeRevision, grantVersion: 1, effects: independent.effects, partyEffects: independent.partyEffects });
    nextOwner = previousOwner;
  }
  // Independent public draft conflict oracle: the withheld revision2 cannot have replaced draft1.
  const alternate = schemaBundleSchema.parse({ ...unpublished, fields: [...bundle.fields, { ...field, fieldId: `${namespace}.flightLeg.legitimate`, label: 'Legitimate current-owner metadata' }] });
  const draft = await x.client.request(`${x.root}/drafts`, alternate, { headers: x.headers }); assert.equal(draft.status, 201, JSON.stringify(draft.body));
  assert.deepEqual(draft.body, alternate);
  await writeFile(join(x.evidence, 'owner-replacement.json'), JSON.stringify({ facts, currentOwnerDraft: draft.body }, null, 2) + '\n');
  console.log(JSON.stringify({ evidence: x.evidence, entrypoints: facts.length, actualStatuses: facts.map(fact => fact.status), currentOwnerDraftRevision: draft.body.revision, effects: [], partyEffects: [] }));
});

test('Native schema template reuse keeps sandbox production grants mappings and immutable releases independent', async t => {
  const evidence = join('.scratch/schema11/http', randomUUID()); await mkdir(evidence, { recursive: true });
  const provider = await sourceProvider(); t.after(async () => { await writeFile(join(evidence, 'provider.json'), JSON.stringify(await provider.control())); await provider.dispose(); });
  const seed = (await provider.control()).records.find((record: { kind: string }) => record.kind === 'flightLeg'); assert.ok(seed);
  await provider.control({ record: { ...seed, externalId: 'synthetic-production-flight', airline: 'OTH', data: { ...seed.data, operatingCarrier: 'OTH' } } });
  const lab = await productLab(); t.after(() => lab.dispose());
  const created = identityCommand(lab.databasePath, 'create', employee); assert.equal(created.status, 0, created.stderr);
  const actorId = JSON.parse(created.stdout).actorId; assert.equal(identityCommand(lab.databasePath, 'assign-operator').status, 0);
  const profiles = [sourceProfile(provider.base, { id: 'sandbox', namespace: 'sandbox-account', environment: 'sandbox', capabilities: ['flight.read'], airlines: ['LAB'] }), sourceProfile(provider.base, { id: 'production', namespace: 'production-account', environment: 'production', capabilities: ['flight.read'], airlines: ['OTH'] })];
  const client = new ProductClient(await lab.start({ integrationProfiles: profiles, productPlatform: { rolloutProvider: schemaRollout } }));
  assert.equal((await client.login()).status, 200);
  const headers = { 'X-CSRF-Token': (await client.session()).body.csrfToken };
  const request = async (path: string, input?: unknown, extra: RequestInit = {}) => {
    const result = await client.request(path, input, extra);
    await appendFile(join(evidence, 'http.jsonl'), JSON.stringify({ method: extra.method ?? (input === undefined ? 'GET' : 'POST'), path, submitted: input ?? null, status: result.status, returned: result.body }) + '\n'); return result;
  };
  const platform = '/api/v1/app/operations/platform';
  const tenant = await request(`${platform}/tenants`, { name: 'Synthetic separate schema installations' }, { headers }); assert.equal(tenant.status, 201);
  const workspace = await request(`${platform}/tenants/${tenant.body.id}/workspaces`, { name: 'Synthetic governed metadata', mode: 'connected', airlines: ['LAB', 'OTH'], stations: ['JFK'] }, { headers }); assert.equal(workspace.status, 201);
  const sourceRoot = `${platform}/workspaces/${workspace.body.id}`, root = `${sourceRoot}/customer-schema`;
  assert.equal((await request(`${sourceRoot}/grants`, { actorId, role: 'administrator', airlines: ['LAB', 'OTH'], stations: ['JFK'], capabilities: ['flight.read'] }, { headers })).status, 201);
  const connections: ReturnType<typeof sourceConnectionSchema.parse>[] = [];
  for (const profile of profiles) {
    const connection = await request(`${sourceRoot}/connections`, { profileId: profile.id }, { headers }); assert.equal(connection.status, 201);
    assert.equal((await request(`${sourceRoot}/connections/${connection.body.id}/sync`, {}, { headers })).status, 200);
    const active = await request(`${sourceRoot}/connections/${connection.body.id}/activate`, {}, { headers }); assert.equal(active.status, 200, JSON.stringify(active.body));
    connections.push(sourceConnectionSchema.parse(connection.body));
  }
  const selected = (route: string, namespace: string) => `${root}/${route}?namespace=${namespace}`;
  const contexts: CustomerSchemaContext[] = [];
  for (const profile of profiles) {
    const result = await request(selected('context', profile.namespace)); assert.equal(result.status, 200);
    const context = customerSchemaContextSchema.parse(result.body); assert.equal(context.canAdmin, true); assert.equal(context.canOperate, false); assert.deepEqual(context.permissions, []);
    assert.equal(context.installation.environment, profile.environment); assert.equal(context.installation.namespace, profile.namespace); contexts.push(context);
  }
  assert.notEqual(contexts[0]!.installation.id, contexts[1]!.installation.id);
  const namespace = `custom.${tenant.body.id}`, field = { fieldId: `${namespace}.flightLeg.shared-template`, namespace, tenantId: tenant.body.id, entityKind: 'flightLeg', definitionRevision: 1, label: 'Shared bounded template', meaning: 'One immutable tenant meaning across independently authorized installations', owner: 'local', localScope: 'tenant', type: { kind: 'text', minLength: 0, maxLength: 256 }, nullable: true,
    applicability: { airlines: ['LAB', 'OTH'], stations: ['JFK'], workspaceIds: [] }, permissions: { read: ['customer.template.read'], write: ['customer.template.write'], search: [], export: [], ai: [] }, dependencies: [], lifecycle: 'active' };
  const bundle = schemaBundleSchema.parse({ contractVersion: 1, tenantId: tenant.body.id, bundleId: 'same-tenant-template', revision: 1, fields: [field], forms: [], layouts: [], packs: [], mappings: [] });
  for (const right of ['read', 'write']) assert.equal((await request(selected('registry', profiles[0]!.namespace), { id: `customer.template.${right}`, label: `Template ${right}` }, { headers })).status, 201);
  for (const profile of profiles) {
    assert.equal((await request(selected('drafts', profile.namespace), bundle, { headers })).status, 201);
    assert.equal((await request(selected('publish', profile.namespace), { expectedActiveRevision: 0, bundle }, { headers })).status, 201);
    assert.deepEqual(customerRegistrySchema.parse((await request(selected('registry', profile.namespace))).body).bundle, bundle);
  }
  const permissions = ['schema.preview', 'customer.template.read'];
  const grant = (profile: typeof profiles[number], airlines: string[]) => request(selected('grants', profile.namespace), { actorId, permissions, airlines, stations: ['JFK'] }, { headers });
  assert.equal((await grant(profiles[0]!, ['LAB'])).status, 201);
  assert.equal((await request(selected('preview', profiles[1]!.namespace), {}, { headers })).status, 403, 'Template publication carries no data/preview grant.');
  assert.deepEqual((await request(selected('grants', profiles[1]!.namespace))).body.grants, []);
  assert.equal((await grant(profiles[1]!, ['OTH'])).status, 201);
  const preview = async (profile: typeof profiles[number]) => {
    const result = await request(selected('preview', profile.namespace), {}, { headers }); assert.equal(result.status, 200);
    const value = customerProjectionSchema.parse(result.body); assert.deepEqual(value.fields, bundle.fields); assert.ok(value.records.length);
    assert.ok(value.records.every(row => row.record.namespace === profile.namespace && row.record.scope.airline === profile.airlines[0] && row.fields.every(entry => entry.value.state === 'unset'))); return value;
  };
  await preview(profiles[0]!); const productionBefore = await preview(profiles[1]!);
  assert.equal((await request(selected(`grants/${actorId}`, profiles[0]!.namespace), undefined, { method: 'DELETE', headers })).status, 200);
  assert.equal((await request(selected('preview', profiles[0]!.namespace), {}, { headers })).status, 403);
  const productionAfter = await preview(profiles[1]!); assert.deepEqual(productionAfter, productionBefore);
  assert.deepEqual((await request(selected('grants', profiles[1]!.namespace))).body.grants, [{ actorId, permissions, airlines: ['OTH'], stations: ['JFK'], version: 1, revoked: 0 }]);
  const providerField: Partial<typeof field> = { ...field, fieldId: `${namespace}.flightLeg.provider-template`, owner: 'provider', permissions: { ...field.permissions, write: [] } }; delete providerField.localScope;
  const wrongMapping = schemaBundleSchema.parse({ ...bundle, revision: 2, fields: [...bundle.fields, providerField], mappings: [{ fieldId: providerField.fieldId, sourceKind: 'flightLeg', namespace: profiles[0]!.namespace, selector: ['handlingContract'], conversion: 'identity', onInvalid: 'quarantine' }] });
  const mapped = await request(selected('publish', profiles[1]!.namespace), { expectedActiveRevision: 1, bundle: wrongMapping }, { headers }); assert.equal(mapped.status, 422); assert.equal(mapped.body.error.code, 'SCHEMA_MAPPING_SCOPE_INVALID');
  const wrongConnection = schemaBundleSchema.parse({ ...wrongMapping, mappings: [{ ...wrongMapping.mappings[0], namespace: profiles[1]!.namespace, connectionId: connections[0]!.id }] });
  const connectionResult = await request(selected('publish', profiles[1]!.namespace), { expectedActiveRevision: 1, bundle: wrongConnection }, { headers }); assert.equal(connectionResult.status, 422); assert.equal(connectionResult.body.error.code, 'SCHEMA_MAPPING_SCOPE_INVALID');
  const oversized = await request(selected('publish', profiles[1]!.namespace), { expectedActiveRevision: 1, bundle, extra: '字'.repeat(800000) }, { headers }); assert.equal(oversized.status, 413);
  for (const profile of profiles) { const registry = customerRegistrySchema.parse((await request(selected('registry', profile.namespace))).body); assert.equal(registry.activeRevision, 1); assert.deepEqual(registry.bundle, bundle); }
  const independent = await provider.control(); assert.deepEqual(independent.effects, []); assert.deepEqual(independent.partyEffects, []);
  await writeFile(join(evidence, 'installations.json'), JSON.stringify({ contexts, productionBefore, productionAfter, mappingStatus: mapped.status, connectionStatus: connectionResult.status, oversizedStatus: oversized.status, effects: independent.effects, partyEffects: independent.partyEffects }, null, 2) + '\n');
  console.log(JSON.stringify({ evidence, installations: contexts.map(context => context.installation), independentPublicationRevision: 1, sandboxRevoked: true, productionGrantVersion: 1, mappingStatuses: [mapped.status, connectionResult.status], oversizedStatus: oversized.status, effects: [], partyEffects: [] }));
});
