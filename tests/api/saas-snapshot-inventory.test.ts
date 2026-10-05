import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "./helpers.js";
import { snapshotProvider } from "../support/snapshot-provider.js";
import { toCanonicalRecord, customerProjectionSchema } from "../../packages/contracts/src/customer-schema.js";

async function inventoryDesk(options: Record<string, unknown> = {}, profile: Record<string, unknown> = {}) {
  const provider = await snapshotProvider();
  const lab = await harness({ integrationProfiles: [{ id: "inventory", adapterId: "snapshot-inventory", label: "Flat inventory", namespace: "inventory-account", tenantIds: ["*"], baseUrl: provider.base, secretRef: "inventory", secrets: { inventory: "independent-inventory-secret" }, capabilities: ["flight.read", "passenger.read"], airlines: ["LAB"], stations: ["JFK"], pollIntervalMs: 60000, freshnessMs: 1000, ...profile }], ...options });
  const client = await lab.client(); await client.staff();
  const tenant = (await client.request("/platform/tenants", { name: "Inventory customer" })).body;
  const workspace = (await client.request(`/platform/tenants/${tenant.id}/workspaces`, { name: "Inventory desk", mode: "connected", airlines: ["LAB"], stations: ["JFK"] })).body;
  const root = `/platform/workspaces/${workspace.id}`;
  const result = await client.request(`${root}/connections`, { profileId: "inventory" });
  return { provider, lab, client, tenant, root, connection: result.body, connectionStatus: result.status, close: async () => { await lab.dispose(); await provider.close(); } };
}

test("snapshot-only inventory uses complete replacement without claiming provider checkpoints or metadata", async () => {
  const x = await inventoryDesk();
  try {
    assert.equal(x.connectionStatus, 201);
    assert.equal((await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {})).status, 200);
    assert.equal((await x.client.request(`${x.root}/connections/${x.connection.id}/activate`, {})).status, 200);
    const before = (await x.client.request(`${x.root}/snapshot`)).body;
    assert.equal(before.records.length, 2);
    const fact = toCanonicalRecord(before.records[0], x.tenant.id);
    assert.equal(fact.provenance?.sourceRevision, undefined);
    assert.equal(fact.provenance?.observedAt, undefined);
    assert.equal(fact.provenance?.sourceEpoch, undefined);
    assert.equal(fact.provenance?.sourceCheckpoint, undefined);
    assert.equal(fact.provenance?.sourceMetadata?.ordering, "none");
    const original = (await x.provider.control()).publication.inventory[0];
    await x.provider.control({ publication: { publicationId: "unrelated:opaque-token", coverage: "complete", inventory: [{ ...original, stand: "Q9" }] } });
    assert.equal((await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {})).status, 200);
    const after = (await x.client.request(`${x.root}/snapshot`)).body;
    assert.equal(after.records.length, 1, "Complete inventory absence withdraws the old second flight.");
    assert.equal(after.records[0].data.gate, "Q9");
    const inspection = await x.provider.control();
    assert.equal(inspection.requests.some((request: any) => request.path === "/changes"), false);
    assert.equal(inspection.requests.some((request: any) => request.method !== "GET"), false);
    assert.deepEqual(inspection.effects, []);
  } finally { await x.close(); }
});

test("snapshot-only preview exposes opaque publication identity without fabricated upstream metadata", async () => {
  const x = await inventoryDesk();
  try {
    const initial = (await x.provider.control()).publication;
    const preview = await x.client.request(`${x.root}/connections/${x.connection.id}/preview`, {});
    assert.equal(preview.status, 200);
    assert.equal(preview.body.checkpoint, null);
    assert.equal(preview.body.publicationId, initial.publicationId);
    assert.equal(preview.body.records.length, 2);
    for (const record of preview.body.records) {
      assert.equal(record.provenance.sourceEpoch, undefined);
      assert.equal(record.provenance.sourceMetadata.revision, "unavailable");
      assert.equal(record.provenance.sourceMetadata.observedAt, "unavailable");
      assert.equal(record.provenance.sourceMetadata.checkpoint, "unavailable");
      assert.equal(record.provenance.sourceMetadata.publicationId, initial.publicationId);
      const canonical = toCanonicalRecord(record, x.tenant.id);
      assert.equal(canonical.provenance?.sourceRevision, undefined);
      assert.equal(canonical.provenance?.observedAt, undefined);
      assert.equal(canonical.provenance?.sourceCheckpoint, undefined);
    }
    await x.provider.control({ publication: { publicationId: "opaque-empty-preview", coverage: "complete", inventory: [] } });
    const empty = await x.client.request(`${x.root}/connections/${x.connection.id}/preview`, {});
    assert.equal(empty.status, 200);
    assert.equal(empty.body.checkpoint, null);
    assert.equal(empty.body.publicationId, "opaque-empty-preview");
    assert.deepEqual(empty.body.records, []);
    assert.equal((await x.provider.control()).requests.some((request: any) => request.path === "/changes"), false);
    assert.deepEqual((await x.provider.control()).effects, []);
  } finally { await x.close(); }
});

test("inventory health does not refresh expired coverage or invent source occurrence time", async () => {
  let now = Date.now();
  const x = await inventoryDesk({ now: () => now });
  try {
    await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {});
    await x.client.request(`${x.root}/connections/${x.connection.id}/activate`, {});
    now += 1001;
    const stale = (await x.client.request(`${x.root}/snapshot`)).body;
    assert.equal(stale.sourceHealth.stale, true);
    assert.equal(stale.sourceHealth.ageMs, 1001);
    assert.equal(stale.sourceHealth.upstreamObservedAt, undefined);
    assert.equal((await x.client.request(`${x.root}/connections/${x.connection.id}/test`, {})).status, 200);
    assert.equal((await x.client.request(`${x.root}/snapshot`)).body.sourceHealth.stale, true, "Connectivity success cannot renew snapshot coverage.");
    await x.provider.control({ available: false });
    assert.equal((await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {})).status, 502);
    assert.equal((await x.client.request(`${x.root}/snapshot`)).body.ready, false);
    await x.provider.control({ available: true });
    assert.equal((await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {})).status, 200);
    const fresh = (await x.client.request(`${x.root}/snapshot`)).body;
    assert.equal(fresh.sourceHealth.stale, false);
    assert.equal(fresh.sourceHealth.ageMs, 0);
    assert.equal(fresh.sourceHealth.upstreamObservedAt, undefined);
  } finally { await x.close(); }
});

test("partial inventory cannot erase known facts or become operationally ready", async () => {
  const x = await inventoryDesk();
  try {
    assert.equal((await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {})).status, 200);
    await x.client.request(`${x.root}/connections/${x.connection.id}/activate`, {});
    const before = (await x.client.request(`${x.root}/snapshot`)).body;
    await x.provider.control({ publication: { publicationId: "partial-only", coverage: "partial", inventory: [] } });
    const partial = await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {});
    assert.equal(partial.status, 409);
    assert.equal(partial.body.error.code, "SNAPSHOT_INCOMPLETE");
    const after = (await x.client.request(`${x.root}/snapshot`)).body;
    assert.equal(after.ready, false);
    assert.deepEqual(after.records.map((record: any) => record.id), before.records.map((record: any) => record.id));
    assert.equal((await x.client.request(`${x.root}/connections/${x.connection.id}/activate`, {})).status, 409);
    await x.provider.control({ publication: { publicationId: "empty-but-complete", coverage: "complete", inventory: [] } });
    assert.equal((await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {})).status, 200);
    const complete = (await x.client.request(`${x.root}/snapshot`)).body;
    assert.equal(complete.ready, true);
    assert.deepEqual(complete.records, []);
  } finally { await x.close(); }
});

test("snapshot-only polling delivers a replacement through authorized SSE without pretending replay", async () => {
  const x = await inventoryDesk({}, { pollIntervalMs: 100, freshnessMs: 5000, maxRequestsPerMinute: 120 });
  const abort = new AbortController();
  try {
    await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {});
    await x.client.request(`${x.root}/connections/${x.connection.id}/activate`, {});
    const response = await fetch(`${x.lab.base}/api/v1${x.root}/events`, { headers: { Cookie: x.client.cookie }, signal: abort.signal });
    assert.equal(response.status, 200);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = decoder.decode((await reader.read()).value);
    assert.ok(text.includes("event: snapshot"));
    const row = (await x.provider.control()).publication.inventory[0];
    await x.provider.control({ publication: { publicationId: "opaque:poll-only", coverage: "complete", inventory: [{ ...row, stand: "SSE9" }] } });
    const timeout = setTimeout(() => abort.abort(), 4000);
    try {
      while (!text.includes("SSE9")) {
        const chunk = await reader.read();
        if (chunk.done) break;
        text += decoder.decode(chunk.value);
      }
    } finally { clearTimeout(timeout); }
    assert.ok(text.includes("SSE9"), "An authoritative polled publication must reach the existing SSE view.");
    const snapshot = (await x.client.request(`${x.root}/snapshot`)).body;
    assert.equal(snapshot.records.length, 1);
    assert.equal(snapshot.records[0].provenance.sourceMetadata.publicationId, "opaque:poll-only");
    const inspection = await x.provider.control();
    assert.equal(inspection.requests.some((request: any) => request.path === "/changes"), false);
    assert.deepEqual(inspection.effects, []);
  } finally { abort.abort(); await x.close(); }
});

test("flat optional inventory codes use the shared typed customer projection and retain unavailable metadata", async () => {
  const x = await inventoryDesk();
  try {
    const flight = (await x.provider.control()).publication.inventory[0];
    const person = { key: "unnamed-person", category: "person", carrier: "LAB", airport: "JFK" };
    const traveler = { key: "inventory-traveler", category: "traveler", carrier: "LAB", airport: "JFK", personKey: person.key, flightKey: flight.key, handlingCode: "INV-HANDLER-A" };
    await x.provider.control({ publication: { publicationId: "customer-publication-1", coverage: "complete", inventory: [flight, person, traveler] } });
    assert.equal((await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {})).status, 200);
    await x.client.request(`${x.root}/connections/${x.connection.id}/activate`, {});
    const root = `${x.root}/customer-schema`;
    const permission = "customer.inventory.read";
    assert.equal((await x.client.request(`${root}/registry`, { id: permission, label: "Read handling agreement" })).status, 201);
    const actorId = (await x.client.request("/session")).body.actorId;
    assert.equal((await x.client.request(`${root}/grants`, { actorId, permissions: ["schema.preview", permission], airlines: ["LAB"], stations: ["JFK"] })).status, 201);
    const namespace = `custom.${x.tenant.id}`;
    const field = { fieldId: `${namespace}.handlingContract`, namespace, tenantId: x.tenant.id, entityKind: "passengerLeg", definitionRevision: 1, label: "Handling agreement", meaning: "Synthetic handling agreement code", owner: "provider", type: { kind: "enum", values: ["standard-handler-a"] }, nullable: false, applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [permission], write: [], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" };
    const bundle = { contractVersion: 1, bundleId: "inventory-custom-fields", tenantId: x.tenant.id, revision: 1, fields: [field], forms: [], layouts: [{ layoutId: "handling-column", entityKind: "passengerLeg", label: "Handling", fieldIds: [field.fieldId], placement: "columns" }], packs: [], mappings: [{ fieldId: field.fieldId, sourceKind: "passengerLeg", namespace: "inventory-account", selector: ["handlingContract"], conversion: "enum", enumMap: { "INV-HANDLER-A": "standard-handler-a" }, onInvalid: "quarantine" }] };
    const published = await x.client.request(`${root}/publish`, { expectedActiveRevision: 0, bundle });
    assert.equal(published.status, 201, JSON.stringify(published.body));
    const initial = customerProjectionSchema.parse((await x.client.request(`${root}/snapshot`)).body);
    const row = initial.records.find(row => row.record.kind === "passengerLeg")!;
    assert.deepEqual(row.fields[0]!.value, { state: "known", value: { type: "enum", value: "standard-handler-a" } });
    assert.equal(row.fields[0]!.provenance?.sourceRevision, undefined);
    assert.equal(row.fields[0]!.provenance?.observedAt, undefined);
    const passenger = initial.records.find(row => row.record.kind === "passenger")!.record;
    if (passenger.kind !== "passenger") throw new Error("Expected the independent person observation.");
    assert.equal(passenger.data.givenName, undefined);
    assert.equal(JSON.stringify((await x.client.request(`${x.root}/snapshot`)).body).includes("INV-HANDLER-A"), false);
    assert.equal((await x.client.request(`${x.root}/grants`, { actorId, role: "airport-agent", capabilities: ["flight.read", "passenger.read", "flight.setGate"], airlines: ["LAB"], stations: ["JFK"] })).status, 201);
    const gateAttempt = await x.client.request(`${x.root}/commands`, { operationId: "225db0aa-96c8-482d-8878-8101b0e79d40", command: "setGate", recordId: initial.records.find(row => row.record.kind === "flightLeg")!.record.id, generation: initial.sourceGeneration, expectedRevision: 1, payload: { gate: "WRITE9" } });
    assert.equal(gateAttempt.status, 422);
    assert.equal(gateAttempt.body.error.code, "CAPABILITY_UNAVAILABLE");
    const { handlingCode: _, ...missing } = traveler;
    await x.provider.control({ publication: { publicationId: "customer-publication-2", coverage: "complete", inventory: [flight, person, missing] } });
    await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {});
    const unavailable = customerProjectionSchema.parse((await x.client.request(`${root}/snapshot`)).body);
    assert.equal(unavailable.records.find(row => row.record.kind === "passengerLeg")!.fields[0]!.value.state, "unavailable");
    await x.provider.control({ publication: { publicationId: "customer-publication-3", coverage: "complete", inventory: [flight, person, { ...traveler, handlingCode: "UNREGISTERED-CODE" }] } });
    await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {});
    const invalid = customerProjectionSchema.parse((await x.client.request(`${root}/snapshot`)).body);
    assert.deepEqual(invalid.records.find(row => row.record.kind === "passengerLeg")!.fields[0]!.value, { state: "quarantined", code: "MAPPING_CODE_UNREGISTERED" });
    const legacy = (await x.client.request(`${x.root}/snapshot`)).body;
    assert.equal(legacy.ready, true, "An invalid optional attribute does not invent or disable core flight facts.");
    assert.equal(legacy.records.some((record: any) => record.kind === "acceptance" || record.kind === "boarding"), false);
    assert.deepEqual((await x.provider.control()).effects, []);
  } finally { await x.close(); }
});

test("an older held inventory capture cannot roll back newer shared account authority", async () => {
  const x = await inventoryDesk();
  let held: Promise<{ status: number; body: any }> | undefined;
  try {
    await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {});
    await x.client.request(`${x.root}/connections/${x.connection.id}/activate`, {});
    const workspace = (await x.client.request(`/platform/tenants/${x.tenant.id}/workspaces`, { name: "Second inventory desk", mode: "connected", airlines: ["LAB"], stations: ["JFK"] })).body;
    const secondRoot = `/platform/workspaces/${workspace.id}`;
    const connection = (await x.client.request(`${secondRoot}/connections`, { profileId: "inventory" })).body;
    assert.equal((await x.client.request(`${secondRoot}/connections/${connection.id}/sync`, {})).status, 200);
    assert.equal((await x.client.request(`${secondRoot}/connections/${connection.id}/activate`, {})).status, 200);
    await x.provider.control({ holdNextInventory: true });
    held = x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {});
    for (let attempt = 0; attempt < 200 && (await x.provider.control()).heldInventories !== 1; attempt++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal((await x.provider.control()).heldInventories, 1);
    const flight = (await x.provider.control()).publication.inventory[0];
    await x.provider.control({ publication: { publicationId: "opaque-newer-local-capture", coverage: "complete", inventory: [{ ...flight, stand: "LOCAL9" }] } });
    assert.equal((await x.client.request(`${secondRoot}/connections/${connection.id}/sync`, {})).status, 200);
    await x.provider.control({ releaseInventories: true });
    const stale = await held;
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, "SOURCE_CHECKPOINT_STALE");
    const current = (await x.client.request(`${secondRoot}/snapshot`)).body;
    assert.equal(current.records.length, 1);
    assert.equal(current.records[0].data.gate, "LOCAL9");
    assert.equal(current.records[0].provenance.sourceMetadata.publicationId, "opaque-newer-local-capture");
    assert.equal((await x.client.request(`${x.root}/connections/${x.connection.id}/sync`, {})).status, 200);
    assert.equal((await x.client.request(`${x.root}/snapshot`)).body.records[0].data.gate, "LOCAL9");
  } finally { await x.provider.control({ releaseInventories: true }); await held?.catch(() => {}); await x.close(); }
});
