import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { nativeDeskFixture, rolloutProvider } from "../support/product-desk-fixture.js";
import { LabClient } from "./helpers.js";

const platform = "/api/v1/app/operations/platform";
const namingRollout: typeof rolloutProvider = {
  ...rolloutProvider,
  metadata: { name: "explicit-realm-binding-contrast" },
  async resolveBooleanEvaluation(key, value) {
    return { value: ["ui.home", "ui.workspace-admin", "ui.client-naming"].includes(key) ? true : value, reason: "STATIC" };
  },
};
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function safeAssociation(value: any) {
  if (!value || typeof value.associationId !== "string") return null;
  return { associationId: value.associationId, workspaceId: value.workspaceId, revision: value.revision,
    station: value.station, profileId: value.profile?.id, code: value.profile?.code,
    hasCaptureReference: typeof value.captureReference === "string" && value.captureReference.length > 0 };
}
function safeReply(value: { status: number; body: any }) {
  return { status: value.status, code: value.body?.error?.code ?? null,
    reference: typeof value.body?.browserReferenceId === "string" ? value.body : null,
    association: safeAssociation(value.body?.value ?? value.body) };
}
async function record(value: unknown) {
  const path = process.env.OPS_NAMING_REALM_FACTS;
  if (!path) return;
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, JSON.stringify(value) + "\n");
}
function effects(databasePath: string, browserReferenceId: string, associationId: string) {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const binding = database.prepare("SELECT id,value FROM naming_browser_bindings WHERE id=?").get(browserReferenceId);
    const association = database.prepare("SELECT id,owner_actor,value FROM naming_associations WHERE id=?").get(associationId);
    assert.ok(binding && association, "The native original binding and association exist independently.");
    const b = JSON.parse(String(binding.value)), a = JSON.parse(String(association.value));
    const counts = Object.fromEntries(["naming_browser_bindings", "naming_associations", "naming_profiles", "naming_mutations", "naming_forgets"].map(table => [table,
      database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count]));
    return { binding: { id: binding.id, revision: b.revision, associationId: b.associationId,
      ownerActorId: b.ownerActorId, realm: b.realm, valueSha256: hash(String(binding.value)) },
      association: { id: association.id, ownerActorId: association.owner_actor, station: a.station,
        revision: a.revision, detached: a.detached ?? false, valueSha256: hash(String(association.value)) }, counts };
  } finally { database.close(); }
}
function setLegacyReference(client: LabClient, reference: string) {
  let replaced = 0;
  client.cookie = client.cookie.split(";").map(pair => {
    const value = pair.trim(), separator = value.indexOf("="), key = value.slice(0, separator);
    if (!key.startsWith("ops_client_reference_")) return value;
    replaced++;
    return key + "=" + reference;
  }).join("; ");
  assert.equal(replaced, 1, "Only the initialized legacy reference metadata changes; the credential and CSRF stay exact.");
}

async function fixture(t: Parameters<typeof nativeDeskFixture>[0]) {
  const native = await nativeDeskFixture(t, [], namingRollout);
  const prefix = `${platform}/workspaces/${native.workspaceId}/client-naming`;
  const runs = await native.client.request(`/api/v1/app/operations/runs?workspaceId=${native.workspaceId}`);
  assert.equal(runs.status, 200); assert.deepEqual(runs.body.runs, []);
  const profile = await native.client.request(prefix + "/profiles", { operationId: randomUUID(), kind: "portable", friendlyLabel: "Native realm original", stations: ["JFK", "ATL"] }, { headers: native.headers });
  assert.equal(profile.status, 201, JSON.stringify(profile.body));
  const unbound = await native.client.request(prefix + "/current");
  assert.equal(unbound.status, 200); assert.equal(unbound.body.state, "unnamed");
  const attached = await native.client.request(prefix + "/associations", { operationId: randomUUID(), profileId: profile.body.value.id,
    station: "JFK", expectedBrowserRevision: unbound.body.reference.bindingRevision }, { headers: native.headers });
  assert.equal(attached.status, 201, JSON.stringify(attached.body));
  const current = await native.client.request(prefix + "/current");
  assert.equal(current.status, 200); assert.equal(current.body.state, "named");
  assert.equal(current.body.association.profile.id, profile.body.value.id);

  const legacy = await LabClient.create(native.lab.base);
  const session = await legacy.request("/session"); assert.equal(session.status, 200);
  const legacyActorId = session.body.actorId;
  assert.ok(typeof legacyActorId === "string" && legacyActorId !== native.actorId);
  assert.equal((await legacy.request("/app/session")).status, 401, "The valid legacy principal has no named credential.");
  const membership = await native.client.request(`${platform}/tenants/${native.tenantId}/memberships`, { actorId: legacyActorId, role: "member" }, { headers: native.headers });
  assert.equal(membership.status, 201, JSON.stringify(membership.body));
  const grant = await native.client.request(`${platform}/workspaces/${native.workspaceId}/grants`, { actorId: legacyActorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK", "ATL"] }, { headers: native.headers });
  assert.equal(grant.status, 201, JSON.stringify(grant.body));
  const legacyRoot = `/platform/workspaces/${native.workspaceId}/client-naming`;
  const access = await legacy.request(`/platform/workspaces/${native.workspaceId}`);
  assert.equal(access.status, 200); assert.equal(access.body.actorId, legacyActorId); assert.equal(access.body.canOperate, true);
  const reference = await legacy.request(legacyRoot + "/browser-reference");
  assert.equal(reference.status, 200); assert.equal(reference.body.associationId, null);
  assert.notEqual(reference.body.browserReferenceId, current.body.reference.browserReferenceId);
  const ownProfile = await legacy.request(legacyRoot + "/profiles", { operationId: randomUUID(), kind: "portable", friendlyLabel: "Legitimate legacy realm original" });
  assert.equal(ownProfile.status, 201, JSON.stringify(ownProfile.body));
  const own = await legacy.request(legacyRoot + "/associations", { operationId: randomUUID(), profileId: ownProfile.body.value.id, station: "JFK", expectedBrowserRevision: reference.body.bindingRevision });
  assert.equal(own.status, 201, JSON.stringify(own.body));
  const moved = await legacy.request(legacyRoot + "/associations", { operationId: randomUUID(), profileId: ownProfile.body.value.id, station: "ATL",
    associationId: own.body.value.associationId, expectedRevision: own.body.value.revision, expectedBrowserRevision: own.body.value.bindingRevision });
  assert.equal(moved.status, 201, JSON.stringify(moved.body)); assert.equal(moved.body.value.station, "ATL");
  const ownRead = await legacy.request(legacyRoot + "/associations/" + moved.body.value.associationId);
  assert.equal(ownRead.status, 200); assert.equal(ownRead.body.profile.code, ownProfile.body.value.code);
  const forgotten = await legacy.request(legacyRoot + "/associations/forget", { operationId: randomUUID(), expectedBrowserRevision: moved.body.value.bindingRevision,
    expectedAssociationId: moved.body.value.associationId, expectedRevision: moved.body.value.revision });
  assert.equal(forgotten.status, 201, JSON.stringify(forgotten.body));
  assert.equal(forgotten.body.value.forgottenAssociationId, moved.body.value.associationId);
  const nativeStill = await native.client.request(prefix + "/current");
  assert.equal(nativeStill.status, 200); assert.deepEqual(nativeStill.body, current.body, "Legitimate legacy actions leave the native association intact.");
  await record({ phase: "prerequisites", temporaryStore: native.lab.directory, nativeActorId: native.actorId, legacyActorId, tenantId: native.tenantId, workspaceId: native.workspaceId,
    native: safeAssociation(current.body.association), nativeReference: current.body.reference, legacyOwnAssociation: safeAssociation(moved.body.value),
    legacyOwnReference: reference.body.browserReferenceId, legacyOwnForgetStatus: forgotten.status, simulatorRuns: runs.body.runs });
  setLegacyReference(legacy, current.body.reference.browserReferenceId);
  return { ...native, legacy, legacyActorId, legacyRoot, prefix, current: current.body,
    before: effects(native.lab.databasePath, current.body.reference.browserReferenceId, current.body.association.associationId) };
}

test("a valid legacy principal cannot read a native actor's captured naming through copied reference metadata", async t => {
  const value = await fixture(t);
  const reference = await value.legacy.request(value.legacyRoot + "/browser-reference");
  const association = await value.legacy.request(value.legacyRoot + "/associations/" + value.current.association.associationId);
  const after = effects(value.lab.databasePath, value.current.reference.browserReferenceId, value.current.association.associationId);
  await record({ phase: "cross-realm-read", reference: safeReply(reference), association: safeReply(association), before: value.before, after });
  assert.deepEqual(after, value.before, "A copied reference read must leave exact binding and registry effects unchanged.");
  assert.ok(association.status >= 400, "A copied reference must not return the native association's profile and fresh capture reference.");
  assert.equal(safeReply(association).association, null);
  assert.ok(reference.status >= 400 || reference.body.revision === null, "Harmless foreign reference metadata cannot expose an owned association revision.");
});

test("a valid legacy principal cannot replace a native actor's browser association using copied reference metadata", async t => {
  const value = await fixture(t), old = value.current.association;
  const input = { operationId: randomUUID(), profileId: old.profile.id, station: "ATL", associationId: old.associationId,
    expectedRevision: old.revision, expectedBrowserRevision: value.current.reference.bindingRevision };
  const reply = await value.legacy.request(value.legacyRoot + "/associations", input);
  const after = effects(value.lab.databasePath, value.current.reference.browserReferenceId, old.associationId);
  const nativeCurrent = await value.client.request(value.prefix + "/current");
  await record({ phase: "cross-realm-replace", input, reply: safeReply(reply), before: value.before, after,
    nativeCurrent: { status: nativeCurrent.status, state: nativeCurrent.body.state, reference: nativeCurrent.body.reference, association: safeAssociation(nativeCurrent.body.association) } });
  assert.deepEqual(after, value.before, "A copied native reference cannot change its binding, association or mutation/forget inventory.");
  assert.ok(reply.status >= 400, "A separate legacy realm cannot adopt the native association.");
  assert.equal(nativeCurrent.status, 200); assert.deepEqual(nativeCurrent.body, value.current);
});

test("a valid legacy principal cannot detach a native actor's browser association using copied reference metadata", async t => {
  const value = await fixture(t), old = value.current.association;
  const input = { operationId: randomUUID(), expectedAssociationId: old.associationId,
    expectedRevision: old.revision, expectedBrowserRevision: value.current.reference.bindingRevision };
  const reply = await value.legacy.request(value.legacyRoot + "/associations/forget", input);
  const after = effects(value.lab.databasePath, value.current.reference.browserReferenceId, old.associationId);
  const nativeCurrent = await value.client.request(value.prefix + "/current");
  await record({ phase: "cross-realm-forget", input, reply: safeReply(reply), before: value.before, after,
    nativeCurrent: { status: nativeCurrent.status, state: nativeCurrent.body.state, reference: nativeCurrent.body.reference, association: safeAssociation(nativeCurrent.body.association) } });
  assert.deepEqual(after, value.before, "A copied native reference cannot detach it or add a foreign original.");
  assert.ok(reply.status >= 400, "A separate legacy realm cannot clear the native actor's browser binding.");
  assert.equal(nativeCurrent.status, 200); assert.deepEqual(nativeCurrent.body, value.current);
});

test("a valid native principal cannot clear a legacy owner's browser binding using copied reference metadata", async t => {
  const value = await nativeDeskFixture(t, [], namingRollout);
  const prefix = platform + "/workspaces/" + value.workspaceId + "/client-naming";
  const legacyRoot = "/platform/workspaces/" + value.workspaceId + "/client-naming";
  const unbound = await value.client.request(prefix + "/current");
  assert.equal(unbound.status, 200); assert.equal(unbound.body.state, "unnamed");
  const legacy = await LabClient.create(value.lab.base);
  const session = await legacy.request("/session"); assert.equal(session.status, 200);
  const actorId = session.body.actorId;
  assert.ok(typeof actorId === "string" && actorId !== value.actorId);
  assert.equal((await legacy.request("/app/session")).status, 401);
  const membership = await value.client.request(platform + "/tenants/" + value.tenantId + "/memberships",
    { actorId, role: "member" }, { headers: value.headers });
  assert.equal(membership.status, 201);
  const grant = await value.client.request(platform + "/workspaces/" + value.workspaceId + "/grants",
    { actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK", "ATL"] }, { headers: value.headers });
  assert.equal(grant.status, 201);
  const access = await legacy.request("/platform/workspaces/" + value.workspaceId);
  assert.equal(access.status, 200); assert.equal(access.body.canOperate, true);
  const reference = await legacy.request(legacyRoot + "/browser-reference");
  assert.equal(reference.status, 200); assert.equal(reference.body.associationId, null);
  const profile = await legacy.request(legacyRoot + "/profiles",
    { operationId: randomUUID(), kind: "portable", friendlyLabel: "Synthetic legacy reverse-realm original", stations: ["JFK", "ATL"] });
  assert.equal(profile.status, 201);
  const attached = await legacy.request(legacyRoot + "/associations",
    { operationId: randomUUID(), profileId: profile.body.value.id, station: "ATL", expectedBrowserRevision: reference.body.bindingRevision });
  assert.equal(attached.status, 201);
  const originalRead = await legacy.request(legacyRoot + "/associations/" + attached.body.value.associationId);
  assert.equal(originalRead.status, 200); assert.equal(originalRead.body.profile.id, profile.body.value.id);
  const originalReference = await legacy.request(legacyRoot + "/browser-reference");
  assert.equal(originalReference.status, 200); assert.equal(originalReference.body.associationId, attached.body.value.associationId);
  assert.notEqual(originalReference.body.browserReferenceId, unbound.body.reference.browserReferenceId);
  const nativeCookie = value.client.cookie;
  const credentialPairs = (cookie: string) => cookie.split(";").map(pair => pair.trim())
    .filter(pair => !pair.startsWith("ops_product_client_reference_")).join("; ");
  let replaced = 0;
  value.client.cookie = nativeCookie.split(";").map(pair => {
    const current = pair.trim(), separator = current.indexOf("="), key = current.slice(0, separator);
    if (!key.startsWith("ops_product_client_reference_")) return current;
    replaced++; return key + "=" + originalReference.body.browserReferenceId;
  }).join("; ");
  assert.equal(replaced, 1); assert.ok(credentialPairs(value.client.cookie) === credentialPairs(nativeCookie));
  const remembered = await value.client.request(prefix + "/current");
  assert.equal(remembered.status, 200); assert.equal(remembered.body.state, "unavailable");
  assert.equal(remembered.body.association, null);
  const deniedRead = await value.client.request(prefix + "/associations/" + attached.body.value.associationId);
  assert.equal(deniedRead.status, 403); assert.equal(deniedRead.body.error.code, "NAMING_BROWSER_REFERENCE_INVALID");
  const before = effects(value.lab.databasePath, originalReference.body.browserReferenceId, attached.body.value.associationId);
  const input = { operationId: randomUUID(), expectedAssociationId: attached.body.value.associationId,
    expectedBrowserRevision: originalReference.body.bindingRevision, expectedRevision: originalRead.body.revision };
  const reply = await value.client.request(prefix + "/associations/forget", input, { headers: value.headers });
  const after = effects(value.lab.databasePath, originalReference.body.browserReferenceId, attached.body.value.associationId);
  const original = await value.client.request(prefix + "/operations/" + input.operationId + "?original=1");
  const ownerRead = await legacy.request(legacyRoot + "/associations/" + attached.body.value.associationId);
  const ownerReference = await legacy.request(legacyRoot + "/browser-reference");
  const ownerForget = await legacy.request(legacyRoot + "/associations/forget",
    { operationId: randomUUID(), expectedBrowserRevision: ownerReference.body.bindingRevision,
      expectedAssociationId: ownerReference.body.associationId,
      ...(ownerReference.body.revision === null ? {} : { expectedRevision: ownerReference.body.revision }) });
  await record({ phase: "native-to-legacy-forget", input, reply: safeReply(reply), before, after,
    original: { status: original.status, state: original.body.state },
    ownerRead: { status: ownerRead.status, code: ownerRead.body?.error?.code ?? null, reference: null, association: safeAssociation(ownerRead.body) }, ownerForget: safeReply(ownerForget) });
  assert.equal(reply.status, 403, "A Native caller cannot clear or adopt a Legacy browser binding.");
  assert.equal(reply.body.error.code, "NAMING_BROWSER_REFERENCE_INVALID");
  assert.deepEqual(after, before, "Copied metadata cannot change the binding or mutation/forget inventory.");
  assert.equal(original.status, 200); assert.equal(original.body.state, "absent");
  assert.equal(ownerRead.status, 200); assert.equal(ownerRead.body.associationId, attached.body.value.associationId);
  assert.equal(ownerForget.status, 201); assert.equal(ownerForget.body.value.forgottenAssociationId, attached.body.value.associationId);
  value.client.cookie = nativeCookie;
  const nativeStill = await value.client.request(prefix + "/current");
  assert.equal(nativeStill.status, 200); assert.deepEqual(nativeStill.body, unbound.body);
});

test("a browser reference this workspace does not hold is replaced in one request and a held reference is left unchanged", async t => {
  const native = await nativeDeskFixture(t, [], namingRollout);
  const prefix = `${platform}/workspaces/${native.workspaceId}/client-naming`;
  const first = await native.client.request(prefix + "/current");
  assert.equal(first.status, 200); assert.equal(first.body.state, "unnamed");
  const held = first.body.reference.browserReferenceId;
  const reference = () => native.client.cookie.split(";").map(pair => pair.trim()).find(pair => pair.startsWith("ops_product_client_reference_"))!.split("=")[1];
  assert.equal(reference(), held);
  // A held reference is current. The reset refuses and nothing changes.
  const refused = await native.client.request(prefix + "/browser-reference/reset", {}, { headers: native.headers });
  assert.equal(refused.status, 409); assert.equal(refused.body.error.code, "NAMING_BROWSER_REFERENCE_CURRENT");
  assert.equal(reference(), held);
  assert.equal((await native.client.request(prefix + "/current")).body.reference.browserReferenceId, held);
  // The browser keeps a reference from another database.
  const stale = "STALE" + randomUUID().replaceAll("-", "");
  native.client.cookie = native.client.cookie.split(";").map(pair => { const value = pair.trim(); return value.startsWith("ops_product_client_reference_") ? value.slice(0, value.indexOf("=") + 1) + stale : value; }).join("; ");
  const blocked = await native.client.request(prefix + "/current");
  assert.equal(blocked.status, 403); assert.equal(blocked.body.error.code, "NAMING_BROWSER_REFERENCE_UNKNOWN");
  // The reset is a mutation. It needs the CSRF header.
  assert.notEqual((await native.client.request(prefix + "/browser-reference/reset", {})).status, 200);
  assert.equal(reference(), stale);
  const reset = await native.client.request(prefix + "/browser-reference/reset", {}, { headers: native.headers });
  assert.equal(reset.status, 200, JSON.stringify(reset.body));
  assert.notEqual(reset.body.browserReferenceId, stale); assert.equal(reference(), reset.body.browserReferenceId);
  const recovered = await native.client.request(prefix + "/current");
  assert.equal(recovered.status, 200); assert.equal(recovered.body.state, "unnamed");
  // The next write succeeds.
  const profile = await native.client.request(prefix + "/profiles", { operationId: randomUUID(), kind: "portable", friendlyLabel: "Recovered desk", stations: ["JFK"] }, { headers: native.headers });
  assert.equal(profile.status, 201, JSON.stringify(profile.body));
  const attached = await native.client.request(prefix + "/associations", { operationId: randomUUID(), profileId: profile.body.value.id, station: "JFK", expectedBrowserRevision: recovered.body.reference.bindingRevision }, { headers: native.headers });
  assert.equal(attached.status, 201, JSON.stringify(attached.body));
});
