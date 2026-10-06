import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { harness, type LabClient } from "./helpers.ts";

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
  const request = { operationId: randomUUID(), profileId: profile.id, station: "JFK" };
  const association = await client.request(`${prefix}/associations`, request);
  assert.equal(association.status, 201);
  const current = association.body.value;
  assert.match(client.cookie, /ops_session=/);
  assert.match(client.cookie, /ops_client_association_/);
  assert.deepEqual((await client.request(`${prefix}/associations`, request)).body, association.body);
  assert.deepEqual((await client.request(`${prefix}/associations/${current.associationId}`)).body, current);
  assert.equal((await client.request(`${prefix}/associations`, { operationId: randomUUID(), profileId: profile.id, station: "ATL" })).status, 409);
  const moved = await client.request(`${prefix}/associations`, { operationId: randomUUID(), profileId: profile.id, station: "ATL", associationId: current.associationId, expectedRevision: current.revision });
  assert.equal(moved.status, 201);
  assert.equal(moved.body.value.associationId, current.associationId);
  assert.equal(moved.body.value.profile.code, profile.code);
  assert.equal(moved.body.value.station, "ATL");
  assert.equal(moved.body.value.revision, 2);
  assert.notEqual(moved.body.value.captureReference, current.captureReference);
  const stale = await client.request(`${prefix}/associations`, { operationId: randomUUID(), profileId: profile.id, station: "JFK", associationId: current.associationId, expectedRevision: 1 });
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
