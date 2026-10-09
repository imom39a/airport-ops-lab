import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { request as httpRequest } from "node:http";
import { writeFile } from "node:fs/promises";
import { ProductClient } from "../support/product-identity.js";
import { testOrigin } from "./helpers.js";
import { snapshotSchema } from "@airline/contracts";
import { DatabaseSync } from "node:sqlite";
import { OriginalOperations, NamingController, OperatingHost } from "../../apps/platform-ui/src/runtime/index.js";
import { createOperationalTransport, OperationalContext, RequestError } from "@airline/operational-client";
import { nativeDeskFixture, rolloutProvider } from "../support/product-desk-fixture.js";

const nativePlatform = "/api/v1/app/operations/platform";
const namingRollout: typeof rolloutProvider = {
  ...rolloutProvider,
  metadata: { name: "explicit-native-naming-fixture" },
  async resolveBooleanEvaluation(key, value) {
    return { value: ["ui.lab", "ui.home", "ui.workspace-admin", "ui.client-naming"].includes(key) ? true : value, reason: "STATIC" };
  },
};
const configuredStations = ["JFK", "ATL", "BOS", "ORD"];
const namingRoot = (workspaceId: string) => `${nativePlatform}/workspaces/${workspaceId}/client-naming`;
async function namingFixture(t: Parameters<typeof nativeDeskFixture>[0], additional: Parameters<typeof nativeDeskFixture>[1] = [], provider = namingRollout) {
  const fixture = await nativeDeskFixture(t, additional, provider);
  assert.equal((await fixture.client.request(`${nativePlatform}/workspaces/${fixture.workspaceId}/grants`, { actorId: fixture.actorId, role: "facilitator", airlines: ["LAB"], stations: configuredStations }, { headers: fixture.headers })).status, 201);
  return { ...fixture, prefix: namingRoot(fixture.workspaceId) };
}
const positionInput = (station = "JFK", position = 1) => ({ operationId: randomUUID(), station, terminalId: "4", terminalLabel: "4", terminalAlias: "T04", locationId: "gate:B12", locationLabel: "B12", locationKind: "gate", locationAlias: "B12XX", position });

test("native NOMAD collision exhaustion preserves retired reservations and allocates no extra profile", async t => {
  const { lab, client, prefix, headers, configurationPath, tenantId } = await namingFixture(t);
  await lab.stop();
  let candidates = 0;
  client.base = await lab.start({ productPlatform: { configurationPath, rolloutProvider: namingRollout }, clientCodeCandidate: () => { ++candidates; return "NOMAD000000001"; } });
  assert.equal((await client.session()).status, 200);
  const input = { operationId: randomUUID(), kind: "portable", friendlyLabel: "Reserved deterministic synthetic NOMAD" };
  const created = await client.request(prefix + "/profiles", input, { headers });
  assert.equal(created.status, 201);
  assert.equal(created.body.value.code, "NOMAD000000001");
  assert.equal(candidates, 1);
  assert.equal((await client.request(`${prefix}/profiles/${created.body.value.id}/retire`, { operationId: randomUUID(), expectedRevision: 1 }, { headers })).status, 201);
  const before = (await client.request(prefix)).body;
  const attempted = { operationId: randomUUID(), kind: "portable", friendlyLabel: "Must not reuse a retired code" };
  const exhausted = await client.request(prefix + "/profiles", attempted, { headers });
  assert.equal(exhausted.status, 503);
  assert.equal(exhausted.body.error.code, "NAMING_ALLOCATION_UNAVAILABLE");
  assert.equal(candidates, 33, "The bounded allocator tries 32 candidates after the reserved code exists.");
  assert.deepEqual((await client.request(prefix)).body, before);
  assert.equal((await client.request(`${prefix}/operations/${attempted.operationId}?original=1`)).body.state, "absent");
  const database = new DatabaseSync(lab.databasePath, { readOnly: true });
  try {
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM naming_codes WHERE tenant_id=?").get(tenantId)!.n, 1);
    assert.equal(database.prepare("SELECT COUNT(*) AS n FROM naming_profiles WHERE tenant_id=?").get(tenantId)!.n, 1);
  } finally { database.close(); }
  assert.deepEqual((await client.request(prefix + "/profiles", input, { headers })).body, created.body);
  assert.equal(candidates, 33, "An admitted exact retry never allocates again.");
});
async function portable(client: ProductClient, prefix: string, headers: Record<string, string>, label = "Synthetic portable") {
  const input = { operationId: randomUUID(), kind: "portable", friendlyLabel: label, stations: configuredStations };
  const saved = await client.request(prefix + "/profiles", input, { headers });
  assert.equal(saved.status, 201, JSON.stringify(saved.body)); return saved.body.value;
}
async function associate(client: ProductClient, prefix: string, headers: Record<string, string>, profileId: string, station = "JFK") {
  const current = (await client.request(prefix + "/current")).body;
  const association = current.state === "named" ? current.association : null;
  const input = { operationId: randomUUID(), profileId, station, expectedBrowserRevision: current.reference.bindingRevision, ...(association ? { associationId: association.associationId, expectedRevision: association.revision } : {}) };
  const saved = await client.request(prefix + "/associations", input, { headers });
  assert.equal(saved.status, 201, JSON.stringify(saved.body)); return { input, receipt: saved.body, association: saved.body.value };
}
function heldPost(t: Parameters<typeof nativeDeskFixture>[0], client: ProductClient, path: string, input: unknown, headers: Record<string, string>) {
  const raw = JSON.stringify(input), midpoint = Math.floor(raw.length / 2);
  let release!: () => void;
  const result = new Promise<{ status: number | undefined; body: any; cookies: string[] | undefined }>((resolve, reject) => {
    const request = httpRequest(client.base + path, { method: "POST", headers: { Cookie: client.cookie, Origin: testOrigin, "Content-Type": "application/json", ...headers } }, response => {
      const chunks: Buffer[] = []; response.on("data", chunk => chunks.push(Buffer.from(chunk)));
      response.on("end", () => resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()), cookies: response.headers["set-cookie"] }));
    });
    t.after(async () => { request.destroy(); }); request.on("error", reject); request.flushHeaders(); request.write(raw.slice(0, midpoint)); release = () => request.end(raw.slice(midpoint));
  });
  return { release, result };
}
function namingFlagBarrier() {
  let remaining = 0, reached!: () => void, release!: () => void, held: Promise<void> | null = null;
  const provider: typeof namingRollout = { ...namingRollout, async resolveBooleanEvaluation(key, value, context) {
    if (key === "ui.client-naming" && held && --remaining === 0) { const pending = held; held = null; reached(); await pending; }
    return { value: ["ui.home", "ui.workspace-admin", "ui.client-naming"].includes(key) ? true : value, reason: "STATIC" };
  } };
  return { provider, hold(nth: number) { remaining = nth; held = new Promise<void>(resolve => { release = resolve; }); return { started: new Promise<void>(resolve => { reached = resolve; }), release: () => release() }; } };
}

test("native fixed alias conflicts report definite rollback for the exact original", async t => {
  const { client, workspaceId, headers } = await nativeDeskFixture(t, [], namingRollout);
  const prefix = `${nativePlatform}/workspaces/${workspaceId}/client-naming`;
  const first = { operationId: randomUUID(), station: "JFK", terminalId: "4", terminalLabel: "4", terminalAlias: "T04", locationId: "B12", locationLabel: "B12", locationKind: "gate", locationAlias: "B12XX", position: 1 };
  const saved = await client.request(prefix + "/positions", first, { headers });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  assert.equal(saved.body.value.code, "JFKT04B12XXP01");
  const before = (await client.request(prefix)).body;
  const input = { ...first, operationId: randomUUID(), locationId: "different-raw-location", locationLabel: "Different gate" };
  const rejected = await client.request(prefix + "/positions", input, { headers });
  assert.equal(rejected.status, 409);
  assert.equal(rejected.body.error.code, "LOCATION_ALIAS_CONFLICT");
  assert.deepEqual((await client.request(prefix)).body, before);
  assert.deepEqual((await client.request(`${prefix}/operations/${input.operationId}?original=1`)).body, { state: "absent", operationId: input.operationId, actorId: (await client.session()).body.identity.actorId, tenantId: saved.body.value.tenantId, workspaceId });
  assert.deepEqual(rejected.body.namingRejection, { effect: "none", operationId: input.operationId, action: "position.create", input });
});

test("a named tenant agent registers one portable original without creating a run", async t => {
  const fixtureOwner: typeof nativeDeskFixture = process.env.OPS_NAMING_REFERENCE_CHECKOUT
    ? (await import(pathToFileURL(join(process.env.OPS_NAMING_REFERENCE_CHECKOUT, "tests/support/product-desk-fixture.ts")).href)).nativeDeskFixture
    : nativeDeskFixture;
  const fixture = await fixtureOwner(t, [], namingRollout);
  const { client, actorId, workspaceId, headers } = fixture;
  assert.equal((await client.request(`${nativePlatform}/workspaces/${workspaceId}/grants`, { actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK", "ATL", "BOS", "ORD"] }, { headers })).status, 201);
  const context = await client.request(nativePlatform + "/context");
  assert.equal(context.status, 200);
  assert.equal(context.body.tenants.find((value: { id: string }) => value.id === fixture.tenantId).role, "tenant-admin");
  const workspace = context.body.workspaces.find((value: { id: string }) => value.id === workspaceId);
  assert.equal(workspace.role, "facilitator");
  assert.deepEqual(workspace.stations, ["JFK", "ATL", "BOS", "ORD", "LAX"]);
  const grants = await client.request(`${nativePlatform}/workspaces/${workspaceId}/grants`);
  assert.deepEqual(grants.body.grants.find((value: { actorId: string }) => value.actorId === actorId).stations, ["JFK", "ATL", "BOS", "ORD"]);
  assert.equal((await client.request("/api/v1/platform/context")).status, 401);
  const runs = await client.request(`/api/v1/app/operations/runs?workspaceId=${workspaceId}`);
  assert.equal(runs.status, 200);
  assert.deepEqual(runs.body.runs, []);
  const prefix = `${nativePlatform}/workspaces/${workspaceId}/client-naming`;
  const original = { operationId: randomUUID(), kind: "portable", friendlyLabel: "Synthetic native mobile" };
  const saved = await client.request(`${prefix}/profiles`, original, { headers });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  assert.equal(saved.body.operationId, original.operationId);
  assert.equal(saved.body.action, "profile.create.portable");
  assert.match(saved.body.value.code, /^NOMAD[0-9A-HJKMNP-TV-Z]{9}$/);
  assert.equal(saved.body.value.code.length, 14);
  assert.equal(saved.body.value.friendlyLabel, original.friendlyLabel);
  const registry = await client.request(prefix);
  assert.equal(registry.status, 200);
  assert.equal(registry.body.canAdmin, true);
  assert.equal(registry.body.canRegister, true);
  assert.deepEqual(registry.body.profiles.map((value: { id: string }) => value.id), [saved.body.value.id]);
  assert.deepEqual((await client.request(`${prefix}/profiles`, original, { headers })).body, saved.body);
  assert.deepEqual((await client.request(`${prefix}/operations/${original.operationId}`)).body, saved.body);
  assert.equal((await client.request(`${prefix}/profiles`, { ...original, friendlyLabel: "Altered input" }, { headers })).status, 409);
  assert.equal((await client.request(`${nativePlatform}/workspaces/${workspaceId}/grants`)).body.grants.find((value: { actorId: string }) => value.actorId === actorId).role, "facilitator");
  assert.deepEqual((await client.request(`/api/v1/app/operations/runs?workspaceId=${workspaceId}`)).body.runs, []);
});

test("native fixed mappings preserve raw Gate and Lobby labels, shared logical positions and retired reservations", async t => {
  const { client, headers, workspaceId, prefix } = await namingFixture(t);
  const firstInput = positionInput(), firstReply = await client.request(prefix + "/positions", firstInput, { headers });
  assert.equal(firstReply.status, 201); const first = firstReply.body.value;
  assert.equal(first.code, "JFKT04B12XXP01"); assert.equal(first.code.length, 14);
  assert.deepEqual((await client.request(prefix + "/positions", { ...firstInput, operationId: randomUUID() }, { headers })).body.value, first);
  const lobbyInput = { ...positionInput(), locationId: "lobby:B12", locationKind: "lobby", locationAlias: "LB12X", position: 99 };
  const lobby = await client.request(prefix + "/positions", lobbyInput, { headers }); assert.equal(lobby.status, 201); assert.equal(lobby.body.value.code, "JFKT04LB12XP99");
  for (const input of [{ ...positionInput(), station: "XXX" }, { ...positionInput(), terminalAlias: "T4" }, { ...positionInput(), position: 100 }]) assert.ok([400, 422].includes((await client.request(prefix + "/positions", input, { headers })).status));
  const conflict = await client.request(prefix + "/positions", { ...positionInput(), terminalId: "long-terminal-label", terminalLabel: "Concourse East 400" }, { headers }); assert.equal(conflict.body.error.code, "TERMINAL_ALIAS_CONFLICT");
  const fixedInput = { operationId: randomUUID(), kind: "fixed", servicePositionId: first.id, friendlyLabel: "Synthetic fixed one" };
  const one = await client.request(prefix + "/profiles", fixedInput, { headers }), two = await client.request(prefix + "/profiles", { ...fixedInput, operationId: randomUUID(), friendlyLabel: "Synthetic fixed two" }, { headers });
  assert.equal(one.status, 201); assert.equal(two.status, 201); assert.notEqual(one.body.value.id, two.body.value.id); assert.equal(two.body.value.code, one.body.value.code);
  const retired = await client.request(`${prefix}/positions/${first.id}/retire`, { operationId: randomUUID(), expectedRevision: 1 }, { headers }); assert.equal(retired.status, 201); assert.equal(retired.body.value.code, first.code);
  const reused = await client.request(prefix + "/positions", { ...firstInput, operationId: randomUUID() }, { headers }); assert.equal(reused.status, 409); assert.equal(reused.body.error.code, "POSITION_RETIRED");
  const fixedDenied = await client.request(prefix + "/profiles", { ...fixedInput, operationId: randomUUID() }, { headers }); assert.equal(fixedDenied.status, 409);
  const registry = (await client.request(prefix)).body;
  assert.deepEqual(registry.terminals.map((row: any) => [row.label, row.alias]), [["4", "T04"]]);
  assert.deepEqual(registry.locations.map((row: any) => [row.label, row.kind, row.alias]), [["B12", "gate", "B12XX"], ["B12", "lobby", "LB12X"]]);
  assert.equal(registry.profiles.length, 2); assert.equal(registry.positions.length, 2);
  assert.deepEqual((await client.request(`/api/v1/app/operations/runs?workspaceId=${workspaceId}`)).body.runs, []);
});

test("native portable allocation and exact retries remain unique under concurrent original submissions", async t => {
  const { client, headers, prefix } = await namingFixture(t);
  const input = { operationId: randomUUID(), kind: "portable", stations: configuredStations };
  const same = await Promise.all([client.request(prefix + "/profiles", input, { headers }), client.request(prefix + "/profiles", input, { headers })]);
  assert.deepEqual(same[0]!.body, same[1]!.body);
  const others = await Promise.all(Array.from({ length: 8 }, (_, i) => portable(client, prefix, headers, `Synthetic concurrent ${i}`)));
  assert.equal(new Set([same[0]!.body.value.code, ...others.map(row => row.code)]).size, 9);
  const update = { operationId: randomUUID(), expectedRevision: 1, friendlyLabel: "Edited portable label" };
  const changed = await client.request(`${prefix}/profiles/${same[0]!.body.value.id}/update`, update, { headers }); assert.equal(changed.status, 201); assert.equal(changed.body.value.code, same[0]!.body.value.code);
  const removed = await client.request(`${prefix}/profiles/${changed.body.value.id}/update`, { operationId: randomUUID(), expectedRevision: 2, friendlyLabel: null }, { headers }); assert.equal(removed.status, 201); assert.equal(removed.body.value.friendlyLabel, undefined);
  assert.equal((await client.request(prefix)).body.profiles.length, 9);
});

test("native browser binding survives same-actor relogin, stays device-local and cannot be adopted by another actor", async t => {
  const { client, headers, prefix, accounts, lab } = await namingFixture(t, [{ username: "naming.other", role: "airport-agent" }]);
  const profile = await portable(client, prefix, headers), linked = await associate(client, prefix, headers, profile.id);
  const originalReference = (await client.request(prefix + "/browser-reference")).body;
  assert.equal((await client.request("/api/auth/sign-out", {})).status, 200); assert.equal((await client.request(prefix + "/current")).status, 401);
  assert.equal((await client.login()).status, 200);
  assert.deepEqual((await client.request(prefix + "/current")).body.association, linked.association);
  const secondDevice = new ProductClient(client.base); assert.equal((await secondDevice.login()).status, 200);
  const secondCurrent = await secondDevice.request(prefix + "/current"); assert.equal(secondCurrent.body.state, "unnamed"); assert.notEqual(secondCurrent.body.reference.browserReferenceId, originalReference.browserReferenceId);
  const beforeCookie = secondDevice.cookie;
  const original = await secondDevice.request(`${prefix}/operations/${linked.input.operationId}?original=1`);
  assert.equal(original.status, 200); assert.equal(original.body.state, "committed"); assert.deepEqual(original.body.receipt, linked.receipt); assert.equal(original.headers.getSetCookie().length, 0); assert.equal(secondDevice.cookie, beforeCookie);
  const other = new ProductClient(client.base); other.cookie = client.cookie;
  assert.equal((await other.login(accounts[0]!.value.username, accounts[0]!.value.password)).status, 200);
  const remembered = await other.request(prefix + "/current"); assert.equal(remembered.body.state, "unavailable"); assert.equal(remembered.body.association, null);
  assert.equal((await other.request(`${prefix}/associations/${linked.association.associationId}`)).status, 403);
  const oh = { "X-CSRF-Token": (await other.session()).body.csrfToken };
  assert.equal((await other.request(prefix + "/associations", { operationId: randomUUID(), profileId: profile.id, station: "JFK", expectedBrowserRevision: originalReference.bindingRevision }, { headers: oh })).status, 403);
  const forgotten = await other.request(prefix + "/associations/forget", { operationId: randomUUID(), expectedBrowserRevision: originalReference.bindingRevision, expectedAssociationId: originalReference.associationId }, { headers: oh }); assert.equal(forgotten.status, 201);
  assert.equal((await other.request(prefix + "/current")).body.state, "unnamed");
  assert.deepEqual((await client.request(`${prefix}/operations/${linked.input.operationId}`)).body, linked.receipt);
  assert.equal((await client.request(`${prefix}/associations/${linked.association.associationId}`)).status, 403, "The remembered reference now belongs to the actor who explicitly cleared it.");
  const records = new DatabaseSync(lab.databasePath);
  try { const stored = records.prepare("SELECT value FROM naming_associations WHERE id=?").get(linked.association.associationId); assert.ok(stored); assert.equal(JSON.parse(String(stored.value)).detached, undefined, "Another actor's explicit forget never detaches the original actor's association record."); }
  finally { records.close(); }
});

test("held native association and forget originals cannot remove a newer browser binding", async t => {
  const { client, headers, prefix } = await namingFixture(t);
  const first = await portable(client, prefix, headers), linked = await associate(client, prefix, headers, first.id);
  const ref = (await client.request(prefix + "/browser-reference")).body;
  const forgetInput = { operationId: randomUUID(), expectedBrowserRevision: ref.bindingRevision, expectedAssociationId: linked.association.associationId, expectedRevision: linked.association.revision };
  const forgotten = await client.request(prefix + "/associations/forget", forgetInput, { headers }); assert.equal(forgotten.status, 201);
  const oldForget = heldPost(t, client, prefix + "/associations/forget", forgetInput, headers);
  const oldAssociate = heldPost(t, client, prefix + "/associations", linked.input, headers);
  const staleInput = { ...linked.input, operationId: randomUUID(), associationId: linked.association.associationId, expectedRevision: 1, expectedBrowserRevision: 1, station: "ATL" };
  const stale = heldPost(t, client, prefix + "/associations", staleInput, headers);
  const replacement = await portable(client, prefix, headers, "New browser client"), current = await associate(client, prefix, headers, replacement.id);
  oldForget.release(); oldAssociate.release(); stale.release();
  assert.deepEqual((await oldForget.result).body, forgotten.body); assert.equal((await oldForget.result).cookies, undefined);
  assert.deepEqual((await oldAssociate.result).body, linked.receipt); assert.equal((await oldAssociate.result).cookies, undefined);
  const rejected = await stale.result; assert.equal(rejected.status, 409); assert.equal(rejected.body.namingRejection.effect, "none");
  assert.equal((await client.request(prefix + "/current")).body.association.profile.id, replacement.id);
  assert.equal((await client.request(prefix + "/browser-reference")).body.associationId, current.association.associationId);
  assert.equal((await client.request(prefix)).body.profiles.length, 2);
});

test("fixed reassignment and NOMAD station moves fence old fresh capture without changing logical operating IDs", async t => {
  const { client, headers, prefix, workspaceId } = await namingFixture(t);
  const jfk = (await client.request(prefix + "/positions", positionInput(), { headers })).body.value;
  const atl = (await client.request(prefix + "/positions", positionInput("ATL"), { headers })).body.value;
  const fixed = (await client.request(prefix + "/profiles", { operationId: randomUUID(), kind: "fixed", servicePositionId: jfk.id }, { headers })).body.value;
  const first = await associate(client, prefix, headers, fixed.id);
  const moved = await client.request(`${prefix}/profiles/${fixed.id}/update`, { operationId: randomUUID(), expectedRevision: 1, servicePositionId: atl.id }, { headers }); assert.equal(moved.status, 201); assert.equal(moved.body.value.code, "ATLT04B12XXP01");
  const unavailable = await client.request(prefix + "/current"); assert.equal(unavailable.body.state, "unavailable"); assert.equal(unavailable.body.association, null);
  const forgotten = await client.request(prefix + "/associations/forget", { operationId: randomUUID(), expectedBrowserRevision: unavailable.body.reference.bindingRevision, expectedAssociationId: first.association.associationId, expectedRevision: unavailable.body.reference.revision }, { headers }); assert.equal(forgotten.status, 201);
  const nomad = await portable(client, prefix, headers), roaming = await associate(client, prefix, headers, nomad.id), changed = await associate(client, prefix, headers, nomad.id, "ATL");
  assert.equal(changed.association.profile.code, nomad.code); assert.equal(changed.association.associationId, roaming.association.associationId); assert.equal(changed.association.revision, roaming.association.revision + 1);
  assert.deepEqual((await client.request(`/api/v1/app/operations/runs?workspaceId=${workspaceId}`)).body.runs, []);
});

test("naming rollout gates registry writes while minimal unnamed binding and exact original lookup stay available", async t => {
  const { client, headers, prefix, configurationPath } = await namingFixture(t);
  const profile = await portable(client, prefix, headers);
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { enabled: true }, clientNaming: { available: false, enabled: false } }));
  assert.equal((await client.request(prefix)).status, 404);
  assert.equal((await client.request(prefix + "/profiles", { operationId: randomUUID(), kind: "portable" }, { headers })).status, 404);
  assert.equal((await client.request(prefix + "/current")).body.state, "unnamed");
  const root = `/api/v1/app/operations/runs`;
  const run = await client.request(root, { workspaceId: (await client.request(nativePlatform + "/context")).body.workspaces[0].id, kind: "staff", preset: "normal" }, { headers }); assert.equal(run.status, 201);
  const ws = await client.request(`${root}/${run.body.runId}/workstations`, { station: "JFK", mode: "lobby" }, { headers }); assert.equal(ws.status, 201);
  const original = { operationId: randomUUID(), command: "pause", workstationId: ws.body.workstationId, expected: {}, payload: {} };
  const saved = await client.request(`${root}/${run.body.runId}/commands`, original, { headers }); assert.equal(saved.status, 200); assert.equal(saved.body.outcome.status, "committed");
  assert.ok(profile.code);
});

test("same-station fixed reassignment returns the current association revision for the first explicit forget", async t => {
  const { client, headers, prefix } = await namingFixture(t);
  const first = (await client.request(prefix + "/positions", positionInput(), { headers })).body.value;
  const second = (await client.request(prefix + "/positions", positionInput("JFK", 2), { headers })).body.value;
  const profile = (await client.request(prefix + "/profiles", { operationId: randomUUID(), kind: "fixed", servicePositionId: first.id }, { headers })).body.value;
  const link = await associate(client, prefix, headers, profile.id);
  assert.equal((await client.request(`${prefix}/profiles/${profile.id}/update`, { operationId: randomUUID(), expectedRevision: 1, servicePositionId: second.id }, { headers })).status, 201);
  const current = (await client.request(prefix + "/current")).body;
  assert.equal(current.state, "named"); assert.equal(current.association.profile.code, second.code); assert.equal(current.association.revision, 2);
  assert.equal(current.reference.revision, current.association.revision);
  const forgotten = await client.request(prefix + "/associations/forget", { operationId: randomUUID(), expectedBrowserRevision: current.reference.bindingRevision, expectedAssociationId: link.association.associationId, expectedRevision: current.reference.revision }, { headers });
  assert.equal(forgotten.status, 201); assert.equal((await client.request(prefix + "/current")).body.state, "unnamed");
});

test("a successful naming commit followed by held delivery and module withdrawal is uncertain and recovers exactly once", async t => {
  const flags = namingFlagBarrier(), { client, headers, prefix, workspaceId, actorId, tenantId, configurationPath } = await namingFixture(t, [], flags.provider);
  const input = { operationId: randomUUID(), kind: "portable", friendlyLabel: "Committed before withdrawal", stations: configuredStations };
  const barrier = flags.hold(3), pending = client.request(prefix + "/profiles", input, { headers });
  await barrier.started;
  try {
    const committed = await client.request(`${prefix}/operations/${input.operationId}?original=1`);
    assert.equal(committed.body.state, "committed"); assert.deepEqual(committed.body.request, { action: "profile.create.portable", input }); assert.deepEqual([committed.body.actorId, committed.body.tenantId, committed.body.workspaceId], [actorId, tenantId, workspaceId]);
    await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { enabled: true }, clientNaming: { available: false } }));
  } finally { barrier.release(); }
  const denied = await pending;
  assert.equal(denied.status, 409); assert.equal(denied.body.error.code, "VIEW_REPLACEMENT_REQUIRED"); assert.equal(denied.body.namingRejection, undefined, "Postcommit delivery denial is not rollback evidence.");
  const recovered = await client.request(`${prefix}/operations/${input.operationId}?original=1`); assert.equal(recovered.body.state, "committed"); assert.equal(recovered.headers.getSetCookie().length, 0);
  await writeFile(configurationPath, JSON.stringify({ workspaceAdmin: { enabled: true }, clientNaming: { enabled: true } }));
  assert.deepEqual((await client.request(prefix + "/profiles", input, { headers })).body, recovered.body.receipt);
  assert.equal((await client.request(prefix)).body.profiles.length, 1);
});

test("fresh native commands require current naming while exact admitted originals keep immutable actor, code and raw location after retirement", async t => {
  const { client, headers, prefix, workspaceId, actorId } = await namingFixture(t);
  const pos = (await client.request(prefix + "/positions", positionInput(), { headers })).body.value;
  const profile = (await client.request(prefix + "/profiles", { operationId: randomUUID(), kind: "fixed", friendlyLabel: "Client at admission", servicePositionId: pos.id }, { headers })).body.value;
  const linked = await associate(client, prefix, headers, profile.id);
  const run = await client.request("/api/v1/app/operations/runs", { workspaceId, kind: "staff", preset: "normal" }, { headers }); assert.equal(run.status, 201);
  const root = `/api/v1/app/operations/runs/${run.body.runId}`;
  const registered = await client.request(root + "/workstations", { mode: "lobby", station: "JFK" }, { headers }); assert.equal(registered.status, 201);
  const before = snapshotSchema.parse((await client.request(root + "/snapshot")).body), flight = before.state.flights[0]!;
  const input = { operationId: randomUUID(), command: "changeGate", workstationId: registered.body.workstationId, expected: { flightRevision: flight.revision }, payload: { flightLegId: flight.id, gate: "N14" } };
  assert.equal((await client.request(root + "/commands", input, { headers })).status, 409);
  const captured = { ...headers, "X-Client-Association": linked.association.associationId, "X-Client-Context": linked.association.captureReference };
  const committed = await client.request(root + "/commands", input, { headers: captured }); assert.equal(committed.status, 200); assert.equal(committed.body.outcome.status, "committed");
  const original = await client.request(`/api/v1/app/operations/originals/runs/${run.body.runId}/operations/${input.operationId}`);
  assert.equal(original.status, 200); assert.deepEqual(original.body.envelope, input); assert.deepEqual(original.body.receipt, committed.body); assert.equal(original.body.actorId, actorId);
  assert.deepEqual(original.body.clientAttribution, { tenantId: profile.tenantId, profileId: profile.id, kind: "fixed", code: profile.code, friendlyLabel: "Client at admission", servicePositionId: pos.id, terminalId: "4", terminalLabel: "4", locationId: "gate:B12", locationLabel: "B12", associationId: linked.association.associationId, associationRevision: 1, station: "JFK" });
  assert.equal((await client.request(`${prefix}/profiles/${profile.id}/retire`, { operationId: randomUUID(), expectedRevision: 1 }, { headers })).status, 201);
  assert.equal((await client.request(prefix + "/current")).body.state, "unavailable");
  const after = snapshotSchema.parse((await client.request(root + "/snapshot")).body);
  const fresh = { ...input, operationId: randomUUID(), expected: { flightRevision: after.state.flights.find(row => row.id === flight.id)!.revision }, payload: { flightLegId: flight.id, gate: "N15" } };
  assert.equal((await client.request(root + "/commands", fresh, { headers: captured })).status, 409); assert.equal((await client.request(root + "/operations/" + fresh.operationId)).status, 404);
  assert.deepEqual((await client.request(root + "/commands", input, { headers: captured })).body, committed.body);
  assert.deepEqual((await client.request(`/api/v1/app/operations/originals/runs/${run.body.runId}/operations/${input.operationId}`)).body, original.body);
  const exported = await client.request(root + "/export"); assert.equal(exported.status, 200);
  const row = exported.body.commands.find((value: any) => value.input.operationId === input.operationId); assert.deepEqual(row.input, input); assert.deepEqual(row.clientAttribution, original.body.clientAttribution); assert.deepEqual(row.outcome, committed.body);
  const encoded = JSON.stringify(exported.body); assert.equal(encoded.includes(linked.association.captureReference), false); assert.equal(encoded.includes(headers["X-CSRF-Token"]!), false);
  assert.equal(snapshotSchema.parse((await client.request(root + "/snapshot")).body).state.flights.find(row => row.id === flight.id)!.gate, "N14");
  assert.deepEqual(snapshotSchema.parse((await client.request(root + "/snapshot")).body).state.workstations, before.state.workstations, "Naming retirement leaves the original opaque workstation records unchanged.");
});
