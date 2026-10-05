import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createControlledProvider } from "../../apps/controlled-provider/src/provider.js";
import { harness } from "./helpers.js";

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "tenant-revalidation-"));
  const provider = await createControlledProvider({ databasePath: join(directory, "provider.sqlite"), token: "scoped-source", controlToken: "scoped-control" });
  provider.server.listen(0, "127.0.0.1"); await once(provider.server, "listening");
  const source = `http://127.0.0.1:${(provider.server.address() as { port: number }).port}`;
  const control = async (input?: unknown): Promise<any> => {
    const response = await fetch(source + (input ? "/control" : "/inspection"), { method: input ? "POST" : "GET", headers: { Authorization: "Bearer scoped-control", "Content-Type": "application/json" }, body: input ? JSON.stringify(input) : undefined });
    assert.equal(response.status, 200); return response.json();
  };
  const lab = await harness({ integrationProfiles: [{ id: "scoped", label: "Scoped source", namespace: "scoped-account", tenantIds: ["*"], baseUrl: source, secretRef: "primary", secrets: { primary: "scoped-source" }, capabilities: ["flight.read", "flight.setGate", "operation.lookup", "passenger.read"], airlines: ["LAB", "ZZ"], stations: ["JFK", "BOS"], pollIntervalMs: 60000 }] });
  const owner = await lab.client(); await owner.staff();
  const tenant = (await owner.request("/platform/tenants", { name: "Ground handler" })).body;
  const workspace = (await owner.request(`/platform/tenants/${tenant.id}/workspaces`, { name: "Carrier desks", mode: "connected", airlines: ["LAB", "ZZ"], stations: ["JFK", "BOS"] })).body;
  const root = `/platform/workspaces/${workspace.id}`;
  const actorId = (await owner.request("/session")).body.actorId;
  await owner.request(`${root}/grants`, { actorId, role: "facilitator", airlines: ["LAB", "ZZ"], stations: ["JFK", "BOS"] });
  const connection = (await owner.request(`${root}/connections`, { profileId: "scoped" })).body;
  const sync = () => owner.request(`${root}/connections/${connection.id}/sync`, {});
  const activate = () => owner.request(`${root}/connections/${connection.id}/activate`, {});
  return { directory, provider, lab, owner, tenant, workspace, root, actorId, connection, control, sync, activate, async dispose() { await lab.dispose(); await provider.close(); await rm(directory, { recursive: true, force: true }); } };
}

test("capability grants preserve explicit empty scope and prevent scoped administrators and observers from expanding action authority", async (t) => {
  const lab = await harness(); t.after(() => lab.dispose());
  const owner = await lab.client(); await owner.staff();
  const tenant = (await owner.request("/platform/tenants", { name: "Capability delegation" })).body;
  const w = (await owner.request(`/platform/tenants/${tenant.id}/workspaces`, { name: "Explicit capabilities", mode: "connected", airlines: ["LAB"], stations: ["JFK"] })).body;
  const root = `/platform/workspaces/${w.id}`;
  const participant = await lab.client(), actorId = (await participant.request("/session")).body.actorId;
  await owner.request(`/platform/tenants/${tenant.id}/memberships`, { actorId, role: "member" });
  assert.equal((await owner.request(`${root}/grants`, { actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: [] })).status, 201);
  assert.deepEqual((await participant.request(root)).body.capabilities, []);
  assert.equal((await owner.request(`${root}/grants`, { actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.setGate"] })).status, 422);
  assert.equal((await owner.request(`${root}/grants`, { actorId, role: "administrator", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] })).status, 201);
  assert.equal((await participant.request(`${root}/invitations`, { role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.setGate"] })).status, 403);
  const invite = await participant.request(`${root}/invitations`, { role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] });
  assert.equal(invite.status, 201);
  const reader = await lab.client();
  assert.equal((await reader.request("/platform/invitations/redeem", { token: invite.body.token })).status, 200);
  assert.deepEqual((await reader.request(root)).body.capabilities, ["flight.read"]);
  assert.equal((await owner.request(`${root}/grants`, { actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: ["invented.board"] })).status, 422);
});

test("one ground-handler tenant serves two carriers with successful distinct airline and station grants", async (t) => {
  const x = await fixture(); t.after(() => x.dispose());
  const source = (await x.control()).records[0];
  await x.control({ record: { ...source, externalId: "ZZ201-JFK-LAX", airline: "ZZ", data: { ...source.data, operatingCarrier: "ZZ", flightNumber: "201", displayFlight: "ZZ201" } } });
  await x.control({ record: { ...source, externalId: "LAB202-BOS-LAX", station: "BOS", data: { ...source.data, departureStation: "BOS", flightNumber: "202", displayFlight: "LAB202" } } });
  assert.equal((await x.sync()).status, 200); assert.equal((await x.activate()).status, 200);
  const participants = await Promise.all(["LAB", "ZZ"].map(async (airline) => {
    const client = await x.lab.client();
    const invitation = await x.owner.request(`${x.root}/invitations`, { role: "airport-agent", airlines: [airline], stations: ["JFK"] });
    assert.equal((await client.request("/platform/invitations/redeem", { token: invitation.body.token })).status, 200);
    return { client, airline };
  }));
  const broad = (await x.owner.request(`${x.root}/snapshot`)).body;
  for (const { client, airline } of participants) {
    const snapshot = (await client.request(`${x.root}/snapshot`)).body;
    assert.equal(snapshot.records.length, 1); assert.equal(snapshot.records[0].airline, airline); assert.equal(snapshot.records[0].station, "JFK");
    const record = snapshot.records[0];
    const command = { operationId: randomUUID(), command: "setGate", recordId: record.id, generation: snapshot.generation, expectedRevision: 1, payload: { gate: airline === "LAB" ? "L7" : "Z7" } };
    assert.equal((await client.request(`${x.root}/commands`, command)).status, 202);
    let receipt: any;
    for (let attempt = 0; attempt < 100; attempt++) {
      receipt = (await client.request(`${x.root}/operations/${command.operationId}`)).body;
      if (receipt.status === "confirmed") break;
      await delay(10);
    }
    assert.equal(receipt.status, "confirmed");
    for (const hidden of broad.records.filter((record: any) => record.airline !== airline || record.station !== "JFK")) {
      assert.equal((await client.request(`${x.root}/commands`, { ...command, operationId: randomUUID(), recordId: hidden.id })).status, 404);
    }
  }
  const effects = (await x.control()).effects;
  assert.equal(effects.length, 2); assert.deepEqual(effects.map((effect: any) => effect.externalId).sort(), ["LAB102-2026-10-04-JFK-LAX", "ZZ201-JFK-LAX"]);
});

test("training context compares pinned, current source and synthetic times, aircraft and counts without merging their authority", async (t) => {
  const x = await fixture(); t.after(() => x.dispose());
  assert.equal((await x.sync()).status, 200); assert.equal((await x.activate()).status, 200);
  const w = (await x.owner.request(`/platform/tenants/${x.tenant.id}/workspaces`, { name: "Training comparison", mode: "training", airlines: ["LAB"], stations: ["JFK"] })).body;
  const root = `/platform/workspaces/${w.id}`;
  await x.owner.request(`${root}/grants`, { actorId: x.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] });
  const c = (await x.owner.request(`${root}/connections`, { profileId: "scoped" })).body;
  assert.equal((await x.owner.request(`${root}/connections/${c.id}/sync`, {})).status, 200);
  assert.equal((await x.owner.request(`${root}/connections/${c.id}/activate`, {})).status, 200);
  const record = (await x.owner.request(`${root}/snapshot`)).body.records[0];
  const run = await x.owner.request("/runs", { kind: "staff", workspaceId: w.id, importRecordId: record.id });
  assert.equal(run.status, 201); x.owner.runId = run.body.runId; await x.owner.register();
  const syntheticBefore = (await x.owner.snapshot()).state;
  const source = (await x.control()).records[0];
  await x.control({ record: { ...source, revision: 2, observedAt: "2026-10-04T11:00:00.000Z", data: { ...source.data, estimatedDeparture: "2026-10-04T14:20:00.000Z", estimatedArrival: "2026-10-04T20:20:00.000Z", aircraftId: "SOURCE-AIRCRAFT-NEW", bookedCount: 149, acceptedCount: 123, boardedCount: 88 } } });
  assert.equal((await x.owner.request(`${root}/connections/${c.id}/sync`, {})).status, 200);
  const context = (await x.owner.request(`/runs/${x.owner.runId}/context`)).body;
  assert.equal(context.training.comparison.imported.estimatedDeparture, "2026-10-04T14:00:00.000Z");
  assert.equal(context.training.comparison.current.estimatedDeparture, "2026-10-04T14:20:00.000Z");
  assert.equal(context.training.comparison.synthetic.estimatedDeparture, "2026-10-04T14:00:00.000Z");
  assert.equal(context.training.comparison.imported.aircraftId, "N-LAB102");
  assert.equal(context.training.comparison.current.aircraftId, "SOURCE-AIRCRAFT-NEW");
  assert.equal(context.training.comparison.synthetic.aircraftId, "synthetic-N-LAB102");
  assert.deepEqual(context.training.comparison.imported.counts, { booked: null, accepted: null, boarded: null });
  assert.deepEqual(context.training.comparison.current.counts, { booked: 149, accepted: 123, boarded: 88 });
  assert.deepEqual(context.training.comparison.synthetic.counts, { booked: 96, accepted: 56, boarded: 0, bagsAccepted: 48, bagsLoaded: 0 });
  assert.deepEqual((await x.owner.snapshot()).state, syntheticBefore);
  assert.equal((await x.control()).effects.length, 0);
});

for (const revocation of ["workspace", "membership", "capability"] as const) {
  test(`${revocation} revocation during original-provider lookup closes the old stream and prevents an external effect`, async (t) => {
    const x = await fixture(); t.after(async () => { await x.control({ releaseOperationLookups: true }); await x.dispose(); });
    assert.equal((await x.sync()).status, 200); assert.equal((await x.activate()).status, 200);
    const participant = await x.lab.client();
    const invitation = await x.owner.request(`${x.root}/invitations`, { role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read", "flight.setGate", "operation.lookup"] });
    assert.equal((await participant.request("/platform/invitations/redeem", { token: invitation.body.token })).status, 200);
    const actorId = (await participant.request("/session")).body.actorId;
    const snapshot = (await participant.request(`${x.root}/snapshot`)).body;
    const abort = new AbortController(); t.after(() => abort.abort());
    const stream = await fetch(`${x.lab.base}/api/v1${x.root}/events`, { headers: { Cookie: participant.cookie }, signal: abort.signal });
    assert.equal(stream.status, 200); const reader = stream.body!.getReader(); await reader.read();
    await x.control({ holdOperationLookup: true });
    const operationId = randomUUID();
    const accepted = await participant.request(`${x.root}/commands`, { operationId, command: "setGate", recordId: snapshot.records[0].id, generation: snapshot.generation, expectedRevision: 1, payload: { gate: "R7" } });
    assert.equal(accepted.status, 202);
    for (let n = 0; n < 100 && (await x.control()).heldOperationLookups !== 1; n++) await delay(10);
    assert.equal((await x.control()).heldOperationLookups, 1);
    const revoked = revocation === "membership"
      ? await x.owner.request(`/platform/tenants/${x.tenant.id}/memberships/${actorId}`, undefined, { method: "DELETE" })
      : revocation === "workspace"
        ? await x.owner.request(`${x.root}/grants/${actorId}`, undefined, { method: "DELETE" })
        : await x.owner.request(`${x.root}/grants`, { actorId, role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] });
    assert.equal(revoked.status, revocation === "capability" ? 201 : 200);
    const ended = await Promise.race([
      (async () => { for (let n = 0; n < 10; n++) if ((await reader.read()).done) return true; return false; })(),
      delay(2000).then(() => false),
    ]);
    assert.equal(ended, true, "The previously authorized live view must close.");
    await x.control({ releaseOperationLookups: true });
    let receipt: any;
    for (let n = 0; n < 100; n++) {
      receipt = (await x.owner.request(`${x.root}/operations/${operationId}`)).body;
      if (receipt.status === "rejected") break;
      await delay(10);
    }
    assert.equal(receipt.status, "rejected");
    assert.equal((await x.control()).effects.length, 0);
    assert.equal((await participant.request(`${x.root}/commands`, { operationId: randomUUID(), command: "setGate", recordId: snapshot.records[0].id, generation: snapshot.generation, expectedRevision: 1, payload: { gate: "R8" } })).status, 403);
    if (revocation !== "capability") assert.equal((await participant.request(`${x.root}/snapshot`)).status, 403);
    else assert.ok(!(await participant.request(`${x.root}/snapshot`)).body.capabilities.includes("flight.setGate"));
  });
}

test("overlapping authorized workspaces share a normalized passenger leg and explicit relationships while carrier and capability grants filter its view", async (t) => {
  const x = await fixture(); t.after(() => x.dispose());
  const source = (await x.control()).records[0];
  const passenger = { externalId: "synthetic-leg-1", kind: "passengerLeg", airline: "LAB", station: "JFK", revision: 1, observedAt: source.observedAt, data: { passengerId: "synthetic-pax-1", operatingLegId: source.externalId, reservationId: "synthetic-pnr-1", itinerarySegmentId: "synthetic-segment-1", entitlementId: "synthetic-entitlement-1" } };
  await x.control({ record: passenger });
  await x.control({ record: { ...passenger, airline: "ZZ", externalId: "synthetic-leg-other-carrier" } });
  assert.equal((await x.sync()).status, 200); assert.equal((await x.activate()).status, 200);
  const workspace = (await x.owner.request(`/platform/tenants/${x.tenant.id}/workspaces`, { name: "Overlapping passenger desk", mode: "connected", airlines: ["LAB"], stations: ["JFK"] })).body;
  const root = `/platform/workspaces/${workspace.id}`;
  const connection = (await x.owner.request(`${root}/connections`, { profileId: "scoped" })).body;
  assert.equal((await x.owner.request(`${root}/connections/${connection.id}/sync`, {})).status, 200);
  assert.equal((await x.owner.request(`${root}/connections/${connection.id}/activate`, {})).status, 200);
  const broad = (await x.owner.request(`${x.root}/snapshot`)).body;
  const overlapping = (await x.owner.request(`${root}/snapshot`)).body;
  const leg = broad.records.find((record: any) => record.externalId === passenger.externalId);
  const sharedLeg = overlapping.records.find((record: any) => record.externalId === passenger.externalId);
  assert.equal(sharedLeg.id, leg.id);
  assert.equal(sharedLeg.relationships.operatingLegId.id, overlapping.records.find((record: any) => record.kind === "flightLeg").id);
  assert.equal(sharedLeg.relationships.passengerId.kind, "passenger");
  assert.equal(sharedLeg.relationships.reservationId.externalId, "synthetic-pnr-1");
  assert.equal(overlapping.records.some((record: any) => record.airline === "ZZ"), false);
  assert.equal(Object.hasOwn(sharedLeg.data, "accepted"), false); assert.equal(Object.hasOwn(sharedLeg.data, "boarded"), false);
  await x.control({ record: { ...passenger, revision: 2, data: { ...passenger.data, itinerarySegmentId: "synthetic-segment-2" } } });
  assert.equal((await x.sync()).status, 200);
  const updated = (await x.owner.request(`${root}/snapshot`)).body.records.find((record: any) => record.id === leg.id);
  assert.equal(updated.relationships.itinerarySegmentId.externalId, "synthetic-segment-2");
  assert.equal(updated.provenance.sourceRevision, 2);
  const observer = await x.lab.client();
  const invitation = await x.owner.request(`${root}/invitations`, { role: "observer", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read"] });
  assert.equal((await observer.request("/platform/invitations/redeem", { token: invitation.body.token })).status, 200);
  assert.deepEqual((await observer.request(`${root}/snapshot`)).body.records.map((record: any) => record.kind), ["flightLeg"]);
  assert.equal((await x.control()).effects.length, 0);
});

test("a participant explicitly addresses two authorized tenants without reusing colliding source identities or another tenant's grants", async (t) => {
  const x = await fixture(); t.after(() => x.dispose());
  assert.equal((await x.sync()).status, 200); assert.equal((await x.activate()).status, 200);
  const other = (await x.owner.request("/platform/tenants", { name: "Second authorized customer" })).body;
  const w = (await x.owner.request(`/platform/tenants/${other.id}/workspaces`, { name: "Second source desk", mode: "connected", airlines: ["LAB"], stations: ["JFK"] })).body;
  const root = `/platform/workspaces/${w.id}`;
  const c = (await x.owner.request(`${root}/connections`, { profileId: "scoped" })).body;
  assert.equal((await x.owner.request(`${root}/connections/${c.id}/sync`, {})).status, 200);
  assert.equal((await x.owner.request(`${root}/connections/${c.id}/activate`, {})).status, 200);
  const participant = await x.lab.client();
  for (const path of [x.root, root]) {
    const invite = await x.owner.request(`${path}/invitations`, { role: "airport-agent", airlines: ["LAB"], stations: ["JFK"], capabilities: ["flight.read", "flight.setGate", "operation.lookup"] });
    assert.equal((await participant.request("/platform/invitations/redeem", { token: invite.body.token })).status, 200);
  }
  const context = (await participant.request("/platform/context")).body;
  assert.ok(context.tenants.some((tenant: any) => tenant.id === x.tenant.id)); assert.ok(context.tenants.some((tenant: any) => tenant.id === other.id));
  const first = (await participant.request(`${x.root}/snapshot`)).body;
  const second = (await participant.request(`${root}/snapshot`)).body;
  assert.equal(first.records[0].externalId, second.records[0].externalId);
  assert.notEqual(first.records[0].id, second.records[0].id);
  assert.notEqual(first.cursor.viewId, second.cursor.viewId);
  const input = { operationId: randomUUID(), command: "setGate", recordId: first.records[0].id, generation: second.generation, expectedRevision: 1, payload: { gate: "T7" } };
  assert.equal((await participant.request(`${root}/commands`, input)).status, 404);
  const participantId = (await participant.request("/session")).body.actorId;
  assert.equal((await x.owner.request(`${x.root}/grants/${participantId}`, undefined, { method: "DELETE" })).status, 200);
  assert.equal((await participant.request(`${x.root}/snapshot`)).status, 403);
  assert.equal((await participant.request(`${root}/snapshot`)).status, 200);
  assert.equal((await participant.request(`${x.root}/operations/${input.operationId}`)).status, 403);
  assert.equal((await x.control()).effects.length, 0);
});
