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
import { customerProjectionSchema, customerRegistrySchema, customerSchemaContextSchema, schemaBundleSchema, type FieldDefinition, type FieldType } from "../../packages/contracts/src/customer-schema.js";
import { heldSchemaRollout, nativeCustomerSchemaFixture } from "../support/product-customer-schema-fixture.js";
import { ProductClient } from "../support/product-identity.js";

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
