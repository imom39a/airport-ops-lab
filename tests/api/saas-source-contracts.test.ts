import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { harness } from "./helpers.js";
import { createControlledProvider } from "../../apps/controlled-provider/src/provider.js";

async function sourceDesk(capabilities = ["flight.read"], mappingVersion = 1, extraProfiles: Record<string, unknown>[] = []) {
  const directory = await mkdtemp(join(tmpdir(), "source-contract-proof-"));
  const provider = await createControlledProvider({ databasePath: join(directory, "provider.sqlite"), token: "source-contract-secret", controlToken: "source-contract-control", callbackSecret: "source-callback-secret" });
  provider.server.listen(0, "127.0.0.1");
  await once(provider.server, "listening");
  const providerBase = `http://127.0.0.1:${(provider.server.address() as { port: number }).port}`;
  const h = await harness({ integrationProfiles: [{ id: "contract", label: "Contract source", namespace: "contract-account", tenantIds: ["*"], baseUrl: providerBase, secretRef: "primary", callbackSecretRef: "callback", secrets: { primary: "source-contract-secret", callback: "source-callback-secret" }, capabilities, mappingVersion, airlines: ["LAB"], stations: ["JFK"], pollIntervalMs: 60000 }, ...extraProfiles] });
  const client = await h.client();
  await client.staff();
  const tenant = (await client.request("/platform/tenants", { name: "Source contract customer" })).body;
  const workspace = (await client.request(`/platform/tenants/${tenant.id}/workspaces`, { name: "Contract desk", mode: "connected", airlines: ["LAB"], stations: ["JFK"] })).body;
  const root = `/platform/workspaces/${workspace.id}`;
  const connection = (await client.request(`${root}/connections`, { profileId: "contract" })).body;
  const control = async (body?: unknown) => (await fetch(providerBase + (body ? "/control" : "/inspection"), { method: body ? "POST" : "GET", headers: { Authorization: "Bearer source-contract-control", "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
  return { h, client, root, tenant, connection, control, dispose: async () => { await h.dispose(); await provider.close(); await rm(directory, { recursive: true, force: true }); } };
}

test("a flight-only connection quarantines undeclared passenger observations instead of exposing a ready passenger view", async () => {
  const x = await sourceDesk();
  try {
    await x.control({ record: { externalId: "synthetic-passenger-leg", kind: "passengerLeg", airline: "LAB", station: "JFK", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { passengerId: "synthetic-passenger", operatingLegId: "LAB102-2026-10-04-JFK-LAX" } } });
    const preview = await x.client.request(`${x.root}/connections/${x.connection.id}/preview`, {});
    assert.ok(preview.body.errors?.includes("SOURCE_CAPABILITY_UNAVAILABLE"));
    assert.ok(!preview.body.records.some((record: any) => record.kind === "passengerLeg"));
    const sync = await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {});
    assert.ok(sync.status >= 400);
    assert.equal((await x.client.request(`${x.root}/snapshot`)).body.ready, false);
    const diagnostics = (await x.client.request(`${x.root}/diagnostics`)).body;
    assert.ok(diagnostics.quarantine.some((entry: any) => entry.code === "SOURCE_CAPABILITY_UNAVAILABLE"));
    assert.deepEqual((await x.control()).effects, []);
  } finally { await x.dispose(); }
});

test("mapping preview diagnoses malformed flight fields and synchronization cannot activate them", async () => {
  const x = await sourceDesk();
  try {
    const record = (await x.control()).records[0];
    await x.control({ record: { ...record, revision: 2, data: { ...record.data, gate: { wrong: "type" }, originDate: "not-a-date" } } });
    const preview = await x.client.request(`${x.root}/connections/${x.connection.id}/preview`, {});
    assert.ok(preview.body.errors.includes("SOURCE_MAPPING_INVALID"));
    assert.deepEqual(preview.body.records, []);
    assert.ok((await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {})).status >= 400);
    assert.equal((await x.client.request(`${x.root}/connections/${x.connection.id}/activate`, {})).status, 409);
    assert.equal((await x.client.request(`${x.root}/snapshot`)).body.ready, false);
  } finally { await x.dispose(); }
});

test("connected codeshares and independent passenger facts preserve explicit stable relationships", async () => {
  const x = await sourceDesk(["flight.read", "reservation.read", "entitlement.read", "passenger.read", "acceptance.read", "seat.read", "document.read", "output.read", "bag.read", "loading.read", "boarding.read", "closeout.read"]);
  try {
    await x.control({ fixture: "passenger-relationships" });
    assert.equal((await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {})).status, 200);
    const snapshot = (await x.client.request(`${x.root}/connections/${x.connection.id}/activate`, {})).body.snapshot;
    const fact = (kind: string) => snapshot.records.find((record: any) => record.kind === kind);
    assert.equal(fact("codeshare").data.marketingCarrier, "ZZ");
    assert.equal(fact("codeshare").relationships.operatingLegId.id, fact("flightLeg").id);
    assert.equal(fact("flightLeg").operatingSubject.operatingCarrier, "LAB");
    assert.equal(fact("flightLeg").operatingSubject.originDate, "2026-10-04");
    assert.equal(fact("itinerarySegment").relationships.marketedFlightId.id, fact("codeshare").id);
    assert.equal(fact("passengerLeg").relationships.reservationId.id, fact("reservation").id);
    assert.equal(fact("passengerLeg").relationships.entitlementId.id, fact("entitlement").id);
    assert.equal(fact("entitlement").data.type, "ticketless");
    assert.equal(fact("entitlement").data.ticketNumber, undefined);
    assert.equal(fact("acceptance").data.status, "not-accepted");
    assert.equal(fact("boarding").data.status, "not-boarded");
    assert.equal(fact("document").data.status, "issued");
    assert.equal(fact("output").data.status, "submitted");
    assert.equal(fact("bag").data.acceptanceStatus, "accepted");
    assert.equal(fact("loading").data.status, "not-loaded");
    assert.equal(fact("closeout").data.status, "open");
    assert.equal(fact("passengerLeg").data.accepted, undefined);
    assert.equal(fact("passengerLeg").data.boarded, undefined);
    assert.deepEqual((await x.control()).effects, []);
  } finally { await x.dispose(); }
});

test("signed controlled callbacks synchronize only their registered connection and reject replay and forged authentication", async () => {
  const x = await sourceDesk();
  try {
    await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {});
    await x.client.request(`${x.root}/connections/${x.connection.id}/activate`, {});
    const url = `${x.h.base}/api/v1/source-callbacks/${x.connection.id}`;
    const record = (await x.control()).records[0];
    await x.control({ record: { ...record, revision: 2, data: { ...record.data, gate: "C80" } }, holdCallbacks: true, sendCallback: { url, eventId: "callback-original" } });
    assert.equal((await x.control()).heldCallbacks, 1);
    assert.equal((await x.client.request(`${x.root}/snapshot`)).body.records[0].data.gate, "A12");
    await x.control({ releaseCallbacks: true });
    let snapshot: any;
    for (let i = 0; i < 100; i++) {
      snapshot = (await x.client.request(`${x.root}/snapshot`)).body;
      if (snapshot.records[0]?.data.gate === "C80") break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(snapshot.records[0].data.gate, "C80");
    assert.ok((await x.control()).callbackResults[0].status < 300);
    await x.control({ sendCallback: { url, eventId: "callback-original" } });
    assert.ok((await x.control()).callbackResults.at(-1).status >= 400);
    const forged = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "X-Source-Signature": "sha256=" + "0".repeat(64) }, body: JSON.stringify({ eventId: "forged", occurredAt: new Date().toISOString(), event: "source.changed" }) });
    assert.equal(forged.status, 401);
    await forged.body?.cancel();
    await x.control({ sendCallback: { url, eventId: "expired", occurredAt: "2020-01-01T00:00:00.000Z" } });
    assert.ok((await x.control()).callbackResults.at(-1).status >= 400);
    assert.deepEqual((await x.control()).effects, []);
  } finally { await x.dispose(); }
});

test("controlled mapping two translates a wire gate alias and reports conflicting aliases", async () => {
  const x = await sourceDesk(["flight.read"], 2);
  try {
    const record = (await x.control()).records[0];
    const { gate, ...data } = record.data;
    await x.control({ record: { ...record, revision: 2, data: { ...data, gateCode: "M22" } } });
    const preview = await x.client.request(`${x.root}/connections/${x.connection.id}/preview`, {});
    assert.deepEqual(preview.body.errors, []);
    assert.equal(preview.body.records[0].data.gate, "M22");
    assert.equal(preview.body.records[0].data.gateCode, undefined);
    await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {});
    const snapshot = (await x.client.request(`${x.root}/connections/${x.connection.id}/activate`, {})).body.snapshot;
    assert.equal(snapshot.records[0].provenance.mappingVersion, 2);
    assert.equal(snapshot.records[0].data.gate, "M22");
    await x.control({ record: { ...record, revision: 3, data: { ...data, gateCode: "M22", gate: "M23" } } });
    const conflict = await x.client.request(`${x.root}/connections/${x.connection.id}/preview`, {});
    assert.ok(conflict.body.errors.includes("SOURCE_MAPPING_CONFLICT"));
  } finally { await x.dispose(); }
});

test("partial flight facts leave operating identity and absent counts unavailable", async () => {
  const x = await sourceDesk();
  try {
    const record = (await x.control()).records[0];
    await x.control({ record: { ...record, revision: 2, data: { gate: "P15" } } });
    assert.equal((await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {})).status, 200);
    const snapshot = (await x.client.request(`${x.root}/connections/${x.connection.id}/activate`, {})).body.snapshot;
    assert.deepEqual(snapshot.records[0].data, { gate: "P15" });
    assert.equal(snapshot.records[0].operatingSubject, undefined);
    assert.equal(snapshot.records[0].data.bookedCount, undefined);
    assert.equal(snapshot.records[0].data.scheduledDeparture, undefined);
  } finally { await x.dispose(); }
});

test("ticketless entitlement cannot manufacture ticket coupon facts", async () => {
  const x = await sourceDesk(["flight.read", "entitlement.read"]);
  try {
    await x.control({ record: { externalId: "ticketless-1", kind: "entitlement", airline: "LAB", station: "JFK", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { passengerId: "passenger-1", itinerarySegmentId: "segment-1", type: "ticketless", ticketNumber: "invented-ticket", couponNumber: "1" } } });
    const preview = await x.client.request(`${x.root}/connections/${x.connection.id}/preview`, {});
    assert.ok(preview.body.errors.includes("SOURCE_MAPPING_INVALID"));
    assert.ok(!preview.body.records.some((record: any) => record.kind === "entitlement"));
    assert.ok((await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {})).status >= 400);
  } finally { await x.dispose(); }
});

test("flight mapping rejects contradictory carrier station and dated identity metadata", async () => {
  const x = await sourceDesk();
  try {
    const record = (await x.control()).records[0];
    await x.control({ record: { ...record, revision: 2, data: { ...record.data, operatingCarrier: "ZZ", departureStation: "LAX" } } });
    const scope = await x.client.request(`${x.root}/connections/${x.connection.id}/preview`, {});
    assert.ok(scope.body.errors.includes("SOURCE_MAPPING_SCOPE_CONFLICT"));
    assert.ok((await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {})).status >= 400);
    await x.control({ record: { ...record, revision: 3, data: { ...record.data, departureLocalDate: "2026-10-05" } } });
    const dated = await x.client.request(`${x.root}/connections/${x.connection.id}/preview`, {});
    assert.ok(dated.body.errors.includes("SOURCE_MAPPING_DATE_CONFLICT"));
    assert.equal((await x.client.request(`${x.root}/snapshot`)).body.ready, false);
  } finally { await x.dispose(); }
});

test("an approved passenger namespace links its operating leg to the configured flight namespace", async () => {
  const directory = await mkdtemp(join(tmpdir(), "source-relationship-proof-"));
  const provider = await createControlledProvider({ databasePath: join(directory, "passengers.sqlite"), token: "passenger-source-secret", controlToken: "passenger-control-secret" });
  provider.server.listen(0, "127.0.0.1");
  await once(provider.server, "listening");
  const base = `http://127.0.0.1:${(provider.server.address() as { port: number }).port}`;
  const control = async (body?: unknown) => (await fetch(base + (body ? "/control" : "/inspection"), { method: body ? "POST" : "GET", headers: { Authorization: "Bearer passenger-control-secret", "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
  const x = await sourceDesk(["flight.read"], 1, [{ id: "passengers", label: "Independent passengers", namespace: "passenger-account", relationshipNamespaces: { operatingLegId: "contract-account" }, tenantIds: ["*"], baseUrl: base, secretRef: "primary", secrets: { primary: "passenger-source-secret" }, capabilities: ["passenger.read"], airlines: ["LAB"], stations: ["JFK"], pollIntervalMs: 60000 }]);
  try {
    const seed = (await control()).records[0];
    await control({ record: { ...seed, revision: 2, deleted: true } });
    await control({ record: { externalId: "independent-passenger-leg", kind: "passengerLeg", airline: "LAB", station: "JFK", revision: 1, observedAt: "2026-10-04T10:00:00.000Z", data: { passengerId: "independent-passenger", operatingLegId: seed.externalId } } });
    await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {});
    const flight = (await x.client.request(`${x.root}/connections/${x.connection.id}/activate`, {})).body.snapshot.records[0];
    const workspace = (await x.client.request(`/platform/tenants/${x.tenant.id}/workspaces`, { name: "Passenger observations", mode: "connected", airlines: ["LAB"], stations: ["JFK"] })).body;
    const root = `/platform/workspaces/${workspace.id}`;
    const connection = (await x.client.request(`${root}/connections`, { profileId: "passengers" })).body;
    assert.equal((await x.client.request(`${root}/connections/${connection.id}/sync`, {})).status, 200);
    const passenger = (await x.client.request(`${root}/connections/${connection.id}/activate`, {})).body.snapshot.records[0];
    assert.equal(passenger.provenance.namespace, "passenger-account");
    assert.equal(flight.provenance.namespace, "contract-account");
    assert.equal(passenger.relationships.operatingLegId.id, flight.id);
    assert.notEqual(passenger.id, flight.id);
    assert.deepEqual((await control()).effects, []);
  } finally { await x.dispose(); await provider.close(); await rm(directory, { recursive: true, force: true }); }
});
