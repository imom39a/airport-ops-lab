import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import { harness, testOrigin, type LabClient } from "./helpers.ts";

export async function namingSetup(client: LabClient) {
  await client.staff();
  const tenant = (await client.request("/platform/tenants", { name: "Synthetic naming customer" })).body;
  const workspace = (await client.request(`/platform/tenants/${tenant.id}/workspaces`, {
    name: "Naming desk", mode: "demo", airlines: ["LAB"], stations: ["JFK", "ATL"],
  })).body;
  const actorId = (await client.request("/session")).body.actorId;
  assert.equal((await client.request(`/platform/workspaces/${workspace.id}/grants`, {
    actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK", "ATL"],
  })).status, 201);
  assert.equal((await client.request(`/platform/workspaces/${workspace.id}/client-naming/browser-reference`)).status, 200);
  return { tenantId: tenant.id, workspaceId: workspace.id, prefix: `/platform/workspaces/${workspace.id}/client-naming`, actorId };
}

export const fixedPosition = (changes: Record<string, unknown> = {}) => ({
  operationId: randomUUID(), station: "JFK", terminalId: "terminal-4", terminalLabel: "4", terminalAlias: "T04",
  locationId: "gate-b12", locationLabel: "B12", locationKind: "gate", locationAlias: "B12XX", position: 1, ...changes,
});

test("fixed positions reserve exact scoped aliases while preserving original airport labels", async (t) => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); const { prefix } = await namingSetup(client);
  const saved = await client.request(`${prefix}/positions`, fixedPosition());
  assert.equal(saved.status, 201);
  assert.equal(saved.body.value.code, "JFKT04B12XXP01");
  assert.equal(saved.body.value.code.length, 14);
  assert.equal(saved.body.value.terminalLabel, "4");
  assert.equal(saved.body.value.locationLabel, "B12");
  const repeat = await client.request(`${prefix}/positions`, fixedPosition());
  assert.equal(repeat.status, 201);
  assert.equal(repeat.body.value.id, saved.body.value.id);
  const collision = await client.request(`${prefix}/positions`, fixedPosition({ locationId: "gate-b12x", locationLabel: "B12X" }));
  assert.equal(collision.status, 409);
  assert.equal(collision.body.error.code, "LOCATION_ALIAS_CONFLICT");
  const visible = await client.request(prefix);
  assert.equal(visible.status, 200);
  assert.equal(visible.body.positions.length, 1);
});

test("portable allocation retries active and retired candidates and recovers one original registration", async (t) => {
  const candidates = ["NOMAD7K3M9X2Q4", "NOMAD7K3M9X2Q4", "NOMADABCDEFGHJ", "NOMAD7K3M9X2Q4", "NOMAD012345678"];
  const lab = await harness({ clientCodeCandidate: () => candidates.shift() }); t.after(() => lab.dispose());
  const client = await lab.client(); const { prefix } = await namingSetup(client);
  const original = { operationId: randomUUID(), kind: "portable", friendlyLabel: "Synthetic mobile" };
  const first = await client.request(`${prefix}/profiles`, original);
  assert.equal(first.status, 201);
  assert.equal(first.body.value.code, "NOMAD7K3M9X2Q4");
  assert.deepEqual((await client.request(`${prefix}/profiles`, original)).body, first.body);
  assert.deepEqual((await client.request(`${prefix}/operations/${original.operationId}`)).body, first.body);
  assert.equal((await client.request(`${prefix}/profiles`, { ...original, friendlyLabel: "Altered" })).status, 409);
  const second = await client.request(`${prefix}/profiles`, { operationId: randomUUID(), kind: "portable" });
  assert.equal(second.status, 201);
  assert.equal(second.body.value.code, "NOMADABCDEFGHJ");
  const retired = await client.request(`${prefix}/profiles/${first.body.value.id}/retire`, { operationId: randomUUID(), expectedRevision: 1 });
  assert.equal(retired.status, 201);
  assert.equal(retired.body.value.lifecycle, "retired");
  const third = await client.request(`${prefix}/profiles`, { operationId: randomUUID(), kind: "portable" });
  assert.equal(third.status, 201);
  assert.equal(third.body.value.code, "NOMAD012345678");
  for (const profile of [first.body.value, second.body.value, third.body.value]) {
    assert.equal(profile.code.length, 14);
    assert.match(profile.code, /^NOMAD[0-9A-HJKMNP-TV-Z]{9}$/);
  }
});

test("browser associations retain current identity, fence replacements and protect conflicting edits", async (t) => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); const { prefix } = await namingSetup(client);
  const profile = (await client.request(`${prefix}/profiles`, { operationId: randomUUID(), kind: "portable", friendlyLabel: "Mobile one" })).body.value;
  const request = { operationId: randomUUID(), profileId: profile.id, station: "JFK", expectedBrowserRevision: 0 };
  const association = await client.request(`${prefix}/associations`, request);
  assert.equal(association.status, 201);
  const current = association.body.value;
  assert.match(client.cookie, /ops_session=/);
  assert.match(client.cookie, /ops_client_reference_/);
  assert.deepEqual((await client.request(`${prefix}/associations`, request)).body, association.body);
  assert.deepEqual((await client.request(`${prefix}/associations/${current.associationId}`)).body, current);
  assert.equal((await client.request(`${prefix}/associations`, { operationId: randomUUID(), profileId: profile.id, station: "ATL", expectedBrowserRevision: 1 })).status, 409);
  const moved = await client.request(`${prefix}/associations`, { operationId: randomUUID(), profileId: profile.id, station: "ATL", associationId: current.associationId, expectedRevision: current.revision, expectedBrowserRevision: 1 });
  assert.equal(moved.status, 201);
  assert.equal(moved.body.value.associationId, current.associationId);
  assert.equal(moved.body.value.profile.code, profile.code);
  assert.equal(moved.body.value.station, "ATL");
  assert.equal(moved.body.value.revision, 2);
  assert.notEqual(moved.body.value.captureReference, current.captureReference);
  const stale = await client.request(`${prefix}/associations`, { operationId: randomUUID(), profileId: profile.id, station: "JFK", associationId: current.associationId, expectedRevision: 1, expectedBrowserRevision: 2 });
  assert.equal(stale.status, 409);
  const label = await client.request(`${prefix}/profiles/${profile.id}/update`, { operationId: randomUUID(), expectedRevision: 1, friendlyLabel: "Mobile renamed" });
  assert.equal(label.status, 201);
  const refreshed = (await client.request(`${prefix}/associations/${current.associationId}`)).body;
  assert.equal(refreshed.profile.code, profile.code);
  assert.equal(refreshed.profile.friendlyLabel, "Mobile renamed");
  assert.equal(refreshed.captureReference, moved.body.value.captureReference);
  assert.equal((await client.request(`${prefix}/profiles/${profile.id}/update`, { operationId: randomUUID(), expectedRevision: 1, friendlyLabel: "Stale edit" })).status, 409);
  const retired = await client.request(`${prefix}/profiles/${profile.id}/retire`, { operationId: randomUUID(), expectedRevision: 2 });
  assert.equal(retired.status, 201);
  assert.equal((await client.request(`${prefix}/associations/${current.associationId}`)).body.error.code, "PROFILE_RETIRED");
  assert.deepEqual((await client.request(`${prefix}/operations/${request.operationId}`)).body, association.body);
});

test("fixed mapping covers raw label variation, shared Gate/Lobby aliases and bounded position capacity", async (t) => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); const { prefix } = await namingSetup(client);
  const cases = [
    ["2E", "T2E", "AB01", "AB01X", "JFKT2EAB01XP01"],
    ["A", "T0A", "A334", "A334X", "JFKT0AA334XP01"],
    ["East satellite", "TES", "511", "511XX", "JFKTES511XXP01"],
    ["4", "T04", "1A", "1AXXX", "JFKT041AXXXP01"],
    ["04", "T0F", "001", "001XX", "JFKT0F001XXP01"],
    ["2E", "T2E", "Concourse AB / Gate 334", "LG334", "JFKT2ELG334P01"],
  ];
  for (const [terminalLabel, terminalAlias, locationLabel, locationAlias, code] of cases) {
    const result = await client.request(`${prefix}/positions`, fixedPosition({ terminalId: `terminal-${terminalLabel}`, terminalLabel, terminalAlias, locationId: `gate-${locationLabel}`, locationLabel, locationAlias }));
    assert.equal(result.status, 201, JSON.stringify(result.body));
    assert.equal(result.body.value.code, code);
    assert.equal(result.body.value.terminalLabel, terminalLabel);
    assert.equal(result.body.value.locationLabel, locationLabel);
  }
  const terminalCollision = await client.request(`${prefix}/positions`, fixedPosition({ terminalId: "terminal-004", terminalLabel: "004", terminalAlias: "T04" }));
  assert.equal(terminalCollision.status, 409);
  assert.equal(terminalCollision.body.error.code, "TERMINAL_ALIAS_CONFLICT");
  const gate = await client.request(`${prefix}/positions`, fixedPosition());
  assert.equal(gate.status, 201);
  const lobbyConflict = await client.request(`${prefix}/positions`, fixedPosition({ locationId: "counter-b12", locationKind: "lobby" }));
  assert.equal(lobbyConflict.body.error.code, "LOCATION_ALIAS_CONFLICT");
  const suffixConflict = await client.request(`${prefix}/positions`, fixedPosition({ locationId: "gate-b12xx", locationLabel: "B12XX" }));
  assert.equal(suffixConflict.body.error.code, "LOCATION_ALIAS_CONFLICT");
  const anotherTerminal = await client.request(`${prefix}/positions`, fixedPosition({ terminalId: "terminal-2E", terminalLabel: "2E", terminalAlias: "T2E" }));
  assert.equal(anotherTerminal.body.value.code, "JFKT2EB12XXP01");
  const last = await client.request(`${prefix}/positions`, fixedPosition({ position: 99 }));
  assert.equal(last.body.value.code, "JFKT04B12XXP99");
  for (const position of [0, 100]) assert.equal((await client.request(`${prefix}/positions`, fixedPosition({ position }))).status, 400);
  assert.equal((await client.request(`${prefix}/positions`, fixedPosition({ station: "NYC" }))).body.error.code, "AIRPORT_NOT_CONFIGURED");
  assert.equal((await client.request(`${prefix}/positions`, fixedPosition({ locationId: "long-label", locationLabel: "AB/334", locationAlias: "AB/334" }))).status, 400);
  const retire = { operationId: randomUUID(), expectedRevision: 1 };
  assert.equal((await client.request(`${prefix}/positions/${last.body.value.id}/retire`, retire)).status, 201);
  assert.equal((await client.request(`${prefix}/positions`, fixedPosition({ position: 99 }))).body.error.code, "POSITION_RETIRED");
  assert.equal((await client.request(`${prefix}/positions`, fixedPosition({ terminalId: "other", terminalAlias: "T04" }))).body.error.code, "TERMINAL_ALIAS_CONFLICT");
});

test("simultaneous portable registrations are unique and simultaneous original retries allocate once", async (t) => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); const { prefix } = await namingSetup(client);
  const requests = Array.from({ length: 20 }, () => ({ operationId: randomUUID(), kind: "portable" }));
  const results = await Promise.all(requests.flatMap((request) => [client.request(`${prefix}/profiles`, request), client.request(`${prefix}/profiles`, request)]));
  assert.ok(results.every((result) => result.status === 201));
  assert.equal(new Set(results.map((result) => result.body.value.id)).size, 20);
  assert.equal(new Set(results.map((result) => result.body.value.code)).size, 20);
  for (let index = 0; index < results.length; index += 2) assert.deepEqual(results[index]!.body, results[index + 1]!.body);
  assert.equal((await client.request(prefix)).body.profiles.length, 20);
});

test("allocation failure reports unavailability without a partial profile and recovers the unchanged retry", async (t) => {
  let unavailable = true;
  const lab = await harness({ clientCodeCandidate: () => { if (unavailable) throw new Error("Synthetic RNG boundary failure"); return "NOMAD012345678"; } }); t.after(() => lab.dispose());
  const client = await lab.client(); const { prefix } = await namingSetup(client);
  const request = { operationId: randomUUID(), kind: "portable" };
  const failed = await client.request(`${prefix}/profiles`, request);
  assert.equal(failed.status, 503);
  assert.equal(failed.body.error.code, "NAMING_ALLOCATION_UNAVAILABLE");
  assert.equal((await client.request(prefix)).body.profiles.length, 0);
  assert.equal((await client.request(`${prefix}/operations/${request.operationId}`)).status, 404);
  unavailable = false;
  assert.equal((await client.request(`${prefix}/profiles`, request)).body.value.code, "NOMAD012345678");
  const exhausted = await client.request(`${prefix}/profiles`, { operationId: randomUUID(), kind: "portable" });
  assert.equal(exhausted.status, 503);
  assert.equal((await client.request(prefix)).body.profiles.length, 1);
});

test("current tenant, naming administration and operational roles constrain profiles and recovery independently", async (t) => {
  const lab = await harness(); t.after(() => lab.dispose());
  const owner = await lab.client(); const { prefix, tenantId, workspaceId, actorId } = await namingSetup(owner);
  const second = await lab.client(); const secondId = (await second.request("/session")).body.actorId;
  await owner.request(`/platform/tenants/${tenantId}/memberships`, { actorId: secondId, role: "member" });
  const grant = (role: string, stations = ["JFK", "ATL"]) => owner.request(`/platform/workspaces/${workspaceId}/grants`, { actorId: secondId, role, airlines: ["LAB"], stations });
  await grant("administrator");
  assert.equal((await second.request(`${prefix}/positions`, fixedPosition())).status, 403);
  assert.equal((await second.request(`${prefix}/profiles`, { operationId: randomUUID(), kind: "portable" })).status, 403);
  await grant("observer");
  await second.request(`${prefix}/browser-reference`);
  const profile = (await owner.request(`${prefix}/profiles`, { operationId: randomUUID(), kind: "portable" })).body.value;
  assert.equal((await second.request(`${prefix}/associations`, { operationId: randomUUID(), profileId: profile.id, station: "JFK", expectedBrowserRevision: 0 })).status, 403);
  await grant("airport-agent", ["JFK"]);
  assert.equal((await second.request(`${prefix}/associations`, { operationId: randomUUID(), profileId: profile.id, station: "ATL", expectedBrowserRevision: 0 })).status, 403);
  assert.equal((await second.request(`${prefix}/profiles/${profile.id}/retire`, { operationId: randomUUID(), expectedRevision: 1 })).status, 403);
  const association = { operationId: randomUUID(), profileId: profile.id, station: "ATL", expectedBrowserRevision: 0 };
  await grant("airport-agent");
  const original = await second.request(`${prefix}/associations`, association);
  assert.equal(original.status, 201);
  await grant("airport-agent", ["JFK"]);
  assert.equal((await second.request(`${prefix}/associations/${original.body.value.associationId}`)).status, 403);
  assert.equal((await second.request(`${prefix}/operations/${association.operationId}`)).status, 403);
  const stranger = await lab.client();
  assert.equal((await stranger.request(prefix)).status, 403);
  assert.equal((await stranger.request(`${prefix}/associations/${original.body.value.associationId}`)).status, 403);
  assert.equal((await stranger.request(`${prefix}/operations/${association.operationId}`)).status, 403);
  const otherTenant = (await owner.request("/platform/tenants", { name: "Other synthetic tenant" })).body;
  const otherWorkspace = (await owner.request(`/platform/tenants/${otherTenant.id}/workspaces`, { name: "Other desk", mode: "demo", airlines: ["LAB"], stations: ["JFK"] })).body;
  await owner.request(`/platform/workspaces/${otherWorkspace.id}/grants`, { actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"] });
  const otherPrefix = `/platform/workspaces/${otherWorkspace.id}/client-naming`;
  await owner.request(`${otherPrefix}/browser-reference`);
  assert.equal((await owner.request(`${otherPrefix}/associations`, { operationId: randomUUID(), profileId: profile.id, station: "JFK", expectedBrowserRevision: 0 })).status, 403);
  assert.equal((await owner.request(`${otherPrefix}/associations/${original.body.value.associationId}`)).status, 403);
  assert.equal((await owner.request(`${otherPrefix}/operations/${association.operationId}`)).status, 404);
  // Naming administration does not widen this employee's operational station grant.
  await owner.request(`/platform/workspaces/${workspaceId}/grants`, { actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"] });
  assert.equal((await owner.request(`${prefix}/associations`, { operationId: randomUUID(), profileId: profile.id, station: "ATL", expectedBrowserRevision: 0 })).status, 403);
  // Tenant administration itself still cannot perform operational profile attachment.
  await owner.request(`/platform/workspaces/${workspaceId}/grants`, { actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK", "ATL"] });
  assert.equal((await owner.request(`${prefix}/associations`, { operationId: randomUUID(), profileId: profile.id, station: "JFK", expectedBrowserRevision: 0 })).status, 403);
  assert.equal((await owner.request(`${prefix}/positions`, fixedPosition())).status, 201);
});

test("visitors own isolated demo naming and explicit fixed reassignment preserves opaque operating identity", async (t) => {
  const lab = await harness(); t.after(() => lab.dispose());
  const visitor = await lab.client(), stranger = await lab.client();
  const demo = "/platform/workspaces/demo-workspace/client-naming";
  const portable = (await visitor.request(`${demo}/profiles`, { operationId: randomUUID(), kind: "portable" })).body.value;
  assert.equal((await visitor.request(demo)).body.profiles.length, 1);
  assert.equal((await stranger.request(demo)).body.profiles.length, 0);
  await stranger.request(`${demo}/browser-reference`);
  assert.equal((await stranger.request(`${demo}/associations`, { operationId: randomUUID(), profileId: portable.id, station: "JFK", expectedBrowserRevision: 0 })).status, 403);
  assert.equal((await visitor.request(`${demo}/positions`, fixedPosition())).status, 403);
  const owner = await lab.client(); const { prefix, workspaceId } = await namingSetup(owner);
  const first = (await owner.request(`${prefix}/positions`, fixedPosition())).body.value;
  const second = (await owner.request(`${prefix}/positions`, fixedPosition({ position: 2 }))).body.value;
  const profile = (await owner.request(`${prefix}/profiles`, { operationId: randomUUID(), kind: "fixed", servicePositionId: first.id })).body.value;
  const original = (await owner.request(`${prefix}/associations`, { operationId: randomUUID(), profileId: profile.id, station: "JFK", expectedBrowserRevision: 0 })).body.value;
  const run = await owner.request("/runs", { preset: "normal", kind: "staff", workspaceId });
  assert.equal(run.status, 201);
  const operating = await owner.request(`/runs/${run.body.runId}/workstations`, { mode: "lobby", station: "JFK" });
  assert.equal(operating.status, 201);
  const reassigned = await owner.request(`${prefix}/profiles/${profile.id}/update`, { operationId: randomUUID(), expectedRevision: 1, servicePositionId: second.id });
  assert.equal(reassigned.status, 201);
  assert.equal(reassigned.body.value.id, profile.id);
  assert.equal(reassigned.body.value.code, "JFKT04B12XXP02");
  const refreshed = (await owner.request(`${prefix}/associations/${original.associationId}`)).body;
  assert.notEqual(refreshed.captureReference, original.captureReference);
  assert.equal(refreshed.profile.id, profile.id);
  assert.equal(refreshed.position.id, second.id);
  assert.equal((await owner.request(prefix)).body.positions.find((position: any) => position.id === first.id).code, "JFKT04B12XXP01");
  assert.equal((await owner.request("/session")).body.workstations.find((workstation: any) => workstation.runId === run.body.runId).workstationId, operating.body.workstationId);
  assert.equal((await owner.request(`${prefix}/positions/${second.id}/retire`, { operationId: randomUUID(), expectedRevision: 1 })).status, 201);
  const recoveredPosition = await owner.request(`${prefix}/profiles/${profile.id}/update`, { operationId: randomUUID(), expectedRevision: 2, servicePositionId: first.id });
  assert.equal(recoveredPosition.status, 201);
  assert.equal(recoveredPosition.body.value.id, profile.id);
  assert.equal(recoveredPosition.body.value.code, "JFKT04B12XXP01");
});

test("signout leaves an unavailable demo association harmless and permits explicit setup for the new actor", async (t) => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); const prefix = "/platform/workspaces/demo-workspace/client-naming";
  await client.request(`${prefix}/browser-reference`);
  const oldProfile = (await client.request(`${prefix}/profiles`, { operationId: randomUUID(), kind: "portable" })).body.value;
  const oldAssociation = (await client.request(`${prefix}/associations`, { operationId: randomUUID(), profileId: oldProfile.id, station: "JFK", expectedBrowserRevision: 0 })).body.value;
  assert.equal((await client.request("/session/signout", {})).status, 200);
  client.csrf = (await client.request("/session")).body.csrfToken;
  assert.match(client.cookie, /ops_client_reference_/);
  assert.equal((await client.request(`${prefix}/associations/${oldAssociation.associationId}`)).status, 403);
  const newProfile = (await client.request(`${prefix}/profiles`, { operationId: randomUUID(), kind: "portable" })).body.value;
  const fresh = await client.request(`${prefix}/associations`, { operationId: randomUUID(), profileId: newProfile.id, station: "JFK", expectedBrowserRevision: 1 });
  assert.equal(fresh.status, 201);
  assert.notEqual(fresh.body.value.associationId, oldAssociation.associationId);
  assert.notEqual(fresh.body.value.profile.code, oldProfile.code);
  assert.equal((await client.request(`${prefix}/associations/${oldAssociation.associationId}`)).status, 403);
  assert.equal((await client.request(prefix)).body.profiles.length, 1);
});

test("explicit forgetting fences the old capture and its lost-reply retry cannot clear a newer association", async (t) => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); const { prefix } = await namingSetup(client);
  const first = (await client.request(`${prefix}/profiles`, { operationId: randomUUID(), kind: "portable" })).body.value;
  const initial = (await client.request(`${prefix}/associations`, { operationId: randomUUID(), profileId: first.id, station: "JFK", expectedBrowserRevision: 0 })).body.value;
  const initialBinding = (await client.request(`${prefix}/browser-reference`)).body;
  assert.equal(initialBinding.associationId, initial.associationId);
  assert.equal(initialBinding.bindingRevision, 1);
  assert.equal(initialBinding.revision, 1);
  const stableCookie = client.cookie;
  const forget = { operationId: randomUUID(), expectedAssociationId: initial.associationId, expectedRevision: 1, expectedBrowserRevision: 1 };
  const forgotten = await client.request(`${prefix}/associations/forget`, forget);
  assert.equal(forgotten.status, 201);
  assert.deepEqual(forgotten.body.value, { forgottenAssociationId: initial.associationId });
  assert.deepEqual((await client.request(`${prefix}/browser-reference`)).body, { browserReferenceId: initialBinding.browserReferenceId, bindingRevision: 2, associationId: null, revision: null });
  assert.equal((await client.request(`${prefix}/associations/${initial.associationId}`)).body.error.code, "NAMING_ASSOCIATION_FORGOTTEN");
  assert.equal((await client.request(prefix)).body.profiles[0].lifecycle, "active");
  assert.equal(client.cookie, stableCookie, "Association and forgetting replies never replace the stable cookie.");
  const nextProfile = (await client.request(`${prefix}/profiles`, { operationId: randomUUID(), kind: "portable" })).body.value;
  const newer = await client.request(`${prefix}/associations`, { operationId: randomUUID(), profileId: nextProfile.id, station: "JFK", expectedBrowserRevision: 2 });
  assert.equal(newer.status, 201);
  assert.equal(newer.body.value.revision, 1);
  assert.equal(newer.body.value.bindingRevision, 3);
  assert.notEqual(newer.body.value.captureReference, initial.captureReference);
  assert.deepEqual((await client.request(`${prefix}/associations/forget`, forget)).body, forgotten.body);
  assert.deepEqual((await client.request(`${prefix}/browser-reference`)).body, { browserReferenceId: initialBinding.browserReferenceId, bindingRevision: 3, associationId: newer.body.value.associationId, revision: 1 });
  assert.equal((await client.request(`${prefix}/associations/${newer.body.value.associationId}`)).body.profile.id, nextProfile.id);
  const stale = await client.request(`${prefix}/associations/forget`, { operationId: randomUUID(), expectedAssociationId: initial.associationId, expectedRevision: 1, expectedBrowserRevision: 1 });
  assert.equal(stale.status, 409);
  assert.equal((await client.request(`${prefix}/associations/${newer.body.value.associationId}`)).body.profile.id, nextProfile.id);
  const missing = await client.request(`${prefix}/associations`, null);
  assert.equal(missing.status, 400);
});

test("held original association replies and stale fresh setup cannot overwrite the current stable browser binding", async (t) => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); const { prefix } = await namingSetup(client);
  const first = (await client.request(`${prefix}/profiles`, { operationId: randomUUID(), kind: "portable" })).body.value;
  const original = { operationId: randomUUID(), profileId: first.id, station: "JFK", expectedBrowserRevision: 0 };
  const saved = await client.request(`${prefix}/associations`, original);
  const association = saved.body.value;
  const hold = (path: string, input: unknown) => {
    const raw = JSON.stringify(input), midpoint = Math.floor(raw.length / 2);
    let release!: () => void;
    const result = new Promise<{ status: number | undefined; body: any; cookies: string[] | undefined }>((resolve, reject) => {
      const request = httpRequest(client.base + "/api/v1" + path, { method: "POST", headers: {
        Cookie: client.cookie, Origin: testOrigin, "Content-Type": "application/json", "X-CSRF-Token": client.csrf,
      } }, (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
        response.on("end", () => resolve({ status: response.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()), cookies: response.headers["set-cookie"] }));
      });
      t.after(() => request.destroy()); request.on("error", reject); request.flushHeaders(); request.write(raw.slice(0, midpoint));
      release = () => request.end(raw.slice(midpoint));
    });
    return { release, result };
  };
  const oldReply = hold(`${prefix}/associations`, original);
  const staleFresh = hold(`${prefix}/associations`, { operationId: randomUUID(), profileId: first.id, station: "ATL", associationId: association.associationId, expectedRevision: 1, expectedBrowserRevision: 1 });
  const forgotten = await client.request(`${prefix}/associations/forget`, { operationId: randomUUID(), expectedAssociationId: association.associationId, expectedRevision: 1, expectedBrowserRevision: 1 });
  assert.equal(forgotten.status, 201);
  const next = (await client.request(`${prefix}/profiles`, { operationId: randomUUID(), kind: "portable" })).body.value;
  const current = await client.request(`${prefix}/associations`, { operationId: randomUUID(), profileId: next.id, station: "JFK", expectedBrowserRevision: 2 });
  assert.equal(current.status, 201);
  oldReply.release(); staleFresh.release();
  const recovered = await oldReply.result;
  assert.deepEqual(recovered.body, saved.body);
  assert.equal(recovered.cookies, undefined, "Old association replies cannot replace a stable cookie.");
  const rejected = await staleFresh.result;
  assert.equal(rejected.status, 409);
  assert.equal(rejected.body.error.code, "NAMING_BROWSER_REVISION_CONFLICT");
  const binding = (await client.request(`${prefix}/browser-reference`)).body;
  assert.equal(binding.associationId, current.body.value.associationId);
  assert.equal(binding.bindingRevision, 3);
  assert.equal((await client.request(`${prefix}/associations/${binding.associationId}`)).body.profile.id, next.id);
});

test("browser bootstrap is stable across concurrent initialization and explicit forgetting clears an unavailable old actor hint", async (t) => {
  const lab = await harness(); t.after(() => lab.dispose());
  const client = await lab.client(); const prefix = "/platform/workspaces/demo-workspace/client-naming";
  const views = await Promise.all(Array.from({ length: 8 }, () => client.request(`${prefix}/browser-reference`)));
  assert.ok(views.every((view) => view.status === 200));
  assert.equal(new Set(views.map((view) => view.body.browserReferenceId)).size, 1);
  const stableCookie = client.cookie;
  const profile = (await client.request(`${prefix}/profiles`, { operationId: randomUUID(), kind: "portable" })).body.value;
  const association = (await client.request(`${prefix}/associations`, { operationId: randomUUID(), profileId: profile.id, station: "JFK", expectedBrowserRevision: 0 })).body.value;
  assert.equal(client.cookie, stableCookie);
  await client.request("/session/signout", {});
  client.csrf = (await client.request("/session")).body.csrfToken;
  const inaccessible = (await client.request(`${prefix}/browser-reference`)).body;
  assert.equal(inaccessible.associationId, association.associationId);
  assert.equal(inaccessible.revision, null);
  assert.equal(inaccessible.bindingRevision, 1);
  const cleared = await client.request(`${prefix}/associations/forget`, { operationId: randomUUID(), expectedAssociationId: association.associationId, expectedBrowserRevision: 1 });
  assert.equal(cleared.status, 201);
  const unnamed = (await client.request(`${prefix}/browser-reference`)).body;
  assert.equal(unnamed.browserReferenceId, inaccessible.browserReferenceId);
  assert.equal(unnamed.associationId, null);
  assert.equal(unnamed.bindingRevision, 2);
  assert.equal((await client.request(prefix)).body.profiles.length, 0);
});
