import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { canonical } from "../../apps/service/src/auth.js";
import { sourceLab, sourceProvider, eventually, gateRequest } from "../support/source-lab.js";

const capabilities = ["flight.read", "passenger.read", "reservation.read", "entitlement.read", "acceptance.read", "boarding.read", "acceptance.checkIn", "boarding.board", "flight.setGate", "operation.lookup"];
async function partyLab(profile: Parameters<typeof sourceLab>[0] = {}, options: Parameters<typeof sourceLab>[1] = {}) {
  const x = await sourceLab({ capabilities, ...profile }, options);
  await x.control({ fixture: "party-passengers" });
  const { connection, snapshot } = await x.create();
  const schema = x.root + "/customer-schema";
  const grant = await x.c.request(schema + "/grants", { actorId: x.actorId, permissions: ["source.actions.approve", "schema.preview", "staff.reference.read"], airlines: ["LAB"], stations: ["JFK"] });
  assert.equal(grant.status, 201, JSON.stringify(grant.body));
  const approve = async (action = "checkIn") => {
    const result = await x.c.request(x.root + "/connections/" + connection.id + "/party-approval", { action });
    assert.equal(result.status, 201, JSON.stringify(result.body));
  };
  const request = (action: "checkIn" | "board" = "checkIn", source = snapshot, count = 3) => ({ contractVersion: 1, operationId: randomUUID(), action, items: source.records.filter((r: any) => r.kind === "passengerLeg").sort((a: any, b: any) => a.externalId.localeCompare(b.externalId)).slice(0, count).map((r: any, n: number) => ({ itemId: "item-" + (n + 1), passengerLegId: r.id, expectedRevision: r.provenance.sourceRevision, input: action === "board" ? { operatingLegId: r.relationships.operatingLegId.id } : {} })) });
  const get = (id: string) => x.c.request(x.root + "/party-operations/" + id);
  return { ...x, connection, snapshot, schema, approve, request, get };
}

test("passenger writes require separate approval and preserve independent check-in and boarding facts", async () => {
  const x = await partyLab();
  try {
    const request = x.request();
    const denied = await x.c.request(x.root + "/party-operations", request);
    assert.equal(denied.status, 403); assert.equal(denied.body.error.code, "PARTY_ACTION_NOT_APPROVED");
    await x.approve();
    const submitted = await x.c.request(x.root + "/party-operations", request);
    assert.equal(submitted.status, 202, JSON.stringify(submitted.body));
    const confirmed = await eventually(() => x.get(request.operationId), (r) => r.body.outcome === "confirmed");
    assert.equal(confirmed.body.resolution, "resolved"); assert.equal(confirmed.body.progress, "finished");
    assert.equal((await x.control()).partyEffects.length, 3);
    assert.ok((await x.control()).records.filter((r: any) => r.kind === "boarding").every((r: any) => r.data.status === "not-boarded"));
    await x.c.request(x.root + "/connections/" + x.connection.id + "/sync", {});
    const fresh = (await x.c.request(x.root + "/snapshot")).body;
    const board = x.request("board", fresh);
    assert.equal((await x.c.request(x.root + "/party-operations", board)).body.error.code, "PARTY_ACTION_NOT_APPROVED");
    await x.approve("board");
    assert.equal((await x.c.request(x.root + "/party-operations", board)).status, 202);
    await eventually(() => x.get(board.operationId), (r) => r.body.outcome === "confirmed");
    const inspection = await x.control();
    assert.equal(inspection.partyEffects.filter((e: any) => e.action === "checkIn").length, 3);
    assert.equal(inspection.partyEffects.filter((e: any) => e.action === "board").length, 3);
    assert.equal((await x.c.request(x.root + "/party-operations", board)).body.outcome, "confirmed");
    assert.equal((await x.control()).partyEffects.length, 6);
  } finally { await x.dispose(); }
});

test("one rejection cannot finish a party while another item is accepted without completion", async () => {
  const x = await partyLab();
  try {
    await x.approve(); await x.control({ partyBehavior: { "item-2": "reject", "item-3": "pending" } });
    const request = x.request();
    await x.c.request(x.root + "/party-operations", request);
    const receipt = await eventually(() => x.get(request.operationId), (r) => r.body.items?.[2].status === "externallyaccepted");
    assert.deepEqual(receipt.body.items.map((i: any) => i.status), ["confirmed", "rejected", "externallyaccepted"]);
    assert.equal(receipt.body.resolution, "unresolved"); assert.equal(receipt.body.outcome, "pending"); assert.equal(receipt.body.progress, "active");
    assert.equal((await x.control()).partyEffects.length, 1);
    const key = receipt.body.groups[0].externalKey;
    await x.control({ resolvePartyOperation: { operationId: key, itemIds: ["item-3"] } });
    const resolved = await eventually(() => x.get(request.operationId), (r) => r.body.outcome === "mixed");
    assert.deepEqual(resolved.body.items.map((i: any) => i.status), ["confirmed", "rejected", "confirmed"]);
    assert.equal(resolved.body.resolution, "resolved"); assert.equal((await x.control()).partyEffects.length, 2);
    const altered = structuredClone(request); altered.items.pop();
    assert.equal((await x.c.request(x.root + "/party-operations", altered)).body.error.code, "OPERATION_ID_REUSED");
    const gate = gateRequest(x.snapshot); gate.operationId = request.operationId;
    assert.equal((await x.c.request(x.root + "/commands", gate)).body.error.code, "OPERATION_ID_REUSED");
  } finally { await x.dispose(); }
});

test("lost party reply and omitted item recover the original submission without repeating confirmed effects", async () => {
  const x = await partyLab();
  try {
    await x.approve(); await x.control({ partyLoseReply: true });
    const request = x.request(); await x.c.request(x.root + "/party-operations", request);
    await eventually(x.control, (i: any) => i.partyEffects.length === 3);
    const confirmed = await eventually(() => x.get(request.operationId), (r) => r.body.outcome === "confirmed");
    const externalKey = confirmed.body.groups[0].externalKey;
    assert.equal((await x.c.request(x.root + "/party-operations", request)).body.groups[0].externalKey, externalKey);
    assert.equal((await x.control()).partyOperations.length, 1); assert.equal((await x.control()).partyEffects.length, 3);

    // A second operating request has one independently committed effect omitted from its reply.
    await x.c.request(x.root + "/connections/" + x.connection.id + "/sync", {});
    const fresh = (await x.c.request(x.root + "/snapshot")).body;
    await x.approve("board"); await x.control({ partyOmitReplyItems: ["item-3"] });
    const board = x.request("board", fresh); await x.c.request(x.root + "/party-operations", board);
    await eventually(x.control, (i: any) => i.partyEffects.length === 6);
    const recovered = await eventually(() => x.get(board.operationId), (r) => r.body.outcome === "confirmed");
    assert.equal(recovered.body.items.length, 3);
    assert.equal((await x.control()).partyEffects.length, 6);
  } finally { await x.dispose(); }
});

test("revocation during original preflight lookup rejects all proven-unsent items without effects", async () => {
  const x = await partyLab();
  try {
    await x.approve(); await x.control({ holdPartyLookup: true });
    const request = x.request(); await x.c.request(x.root + "/party-operations", request);
    await eventually(x.control, (i: any) => i.heldPartyLookups === 1);
    await x.c.request(x.root + "/grants", { actorId: x.actorId, role: "observer", airlines: ["LAB"], stations: ["JFK"] });
    await x.control({ releasePartyLookups: true });
    const rejected = await eventually(() => x.get(request.operationId), (r) => r.body.outcome === "rejected");
    assert.ok(rejected.body.items.every((i: any) => i.status === "rejected"));
    assert.equal((await x.control()).partyEffects.length, 0);
    assert.equal((await x.control()).partyOperations.length, 0);
  } finally { await x.control({ releasePartyLookups: true }); await x.dispose(); }
});

test("unresolved passenger work fences affected source cutover and metadata cannot reinterpret its saved group", async () => {
  const x = await partyLab();
  try {
    await x.approve(); await x.control({ partyBehavior: { "item-1": "pending" } });
    const request = x.request("checkIn", x.snapshot, 1);
    await x.c.request(x.root + "/party-operations", request);
    const original = await eventually(() => x.get(request.operationId), (r) => r.body.items?.[0].status === "externallyaccepted");
    const emptyBundle = { contractVersion: 1, bundleId: "party-metadata", tenantId: x.tenant.id, revision: 1, fields: [], forms: [], layouts: [], packs: [], mappings: [] };
    const published = await x.c.request(x.schema + "/publish", { expectedActiveRevision: 0, bundle: emptyBundle });
    assert.equal(published.status, 201, JSON.stringify(published.body));
    assert.equal(published.body.schemaRevision, 1);
    const pendingAfterPublication = await x.get(request.operationId);
    assert.deepEqual(pendingAfterPublication.body.groups, original.body.groups, "A metadata publication must not rebind the original interpretation.");
    assert.equal(pendingAfterPublication.body.groups[0].interpretation.schemaRevision, 0);
    const candidate = (await x.c.request(x.root + "/connections", { profileId: x.profile.id })).body;
    await x.c.request(x.root + "/connections/" + candidate.id + "/sync", {});
    const blocked = await x.c.request(x.root + "/connections/" + candidate.id + "/activate", { capabilities: ["acceptance.checkIn"], replace: true });
    assert.equal(blocked.status, 409); assert.equal(blocked.body.error.code, "UNRESOLVED_OPERATIONS");
    const paused = await x.c.request(x.root + "/connections/" + x.connection.id + "/pause", { dispatchPaused: true });
    assert.equal(paused.status, 200);
    assert.equal((await x.c.request(x.root + "/connections/" + x.connection.id + "/pause", { dispatchPaused: false })).body.error.code, "RECONCILIATION_REQUIRED");
    await x.control({ resolvePartyOperation: { operationId: original.body.groups[0].externalKey } });
    const recovered = await x.get(request.operationId);
    assert.equal(recovered.body.outcome, "confirmed");
    assert.deepEqual(recovered.body.groups, original.body.groups);
    assert.equal((await x.control()).partyEffects.length, 1);
  } finally { await x.dispose(); }
});


test("an incomplete customer capture form is not a new controlled check-in prerequisite", async () => {
  const x = await partyLab();
  try {
    const read = "customer.assistance.read", write = "customer.assistance.write";
    for (const id of [read, write]) assert.equal((await x.c.request(x.schema + "/registry", { id, label: id })).status, 201);
    assert.equal((await x.c.request(x.schema + "/grants", { actorId: x.actorId, permissions: ["source.actions.approve", "schema.preview", read, write], airlines: ["LAB"], stations: ["JFK"] })).status, 201);
    const namespace = "custom." + x.tenant.id, fieldId = namespace + ".assistanceOwner";
    const field = { fieldId, namespace, tenantId: x.tenant.id, entityKind: "passengerLeg", definitionRevision: 1, label: "Assistance owner", meaning: "Synthetic local assistance handoff", owner: "local", localScope: "tenant", type: { kind: "text", minLength: 1, maxLength: 80 }, nullable: false, applicability: { airlines: ["LAB"], stations: ["JFK"], workspaceIds: [] }, permissions: { read: [read], write: [write], search: [], export: [], ai: [] }, dependencies: [], lifecycle: "active" };
    const bundle = { contractVersion: 1, bundleId: "required-assistance", tenantId: x.tenant.id, revision: 1, fields: [field], forms: [{ formId: "assistance", entityKind: "passengerLeg", label: "Assistance capture", fieldIds: [fieldId], requiredFieldIds: [fieldId] }], layouts: [], packs: [], mappings: [] };
    const publication = await x.c.request(x.schema + "/publish", { expectedActiveRevision: 0, bundle });
    assert.equal(publication.status, 201, JSON.stringify(publication.body));
    await x.approve();
    const before = (await x.c.request(x.root + "/snapshot")).body;
    assert.ok(before.capabilities.includes("acceptance.checkIn"));
    assert.ok(!before.capabilities.includes("boarding.board"));
    const request = x.request();
    assert.equal((await x.c.request(x.root + "/party-operations", request)).status, 202);
    const confirmed = await eventually(() => x.get(request.operationId), (r) => r.body.outcome === "confirmed");
    assert.equal(confirmed.body.groups[0].interpretation.schemaRevision, 1);
    assert.equal((await x.control()).partyEffects.length, 3);
    const query = await x.c.request(x.schema + "/query", { contractVersion: 1, kind: "passengerLeg", fields: { required: [fieldId], optional: [] }, filters: [], sorts: [], limit: 100, reader: { versions: [1], features: [] } });
    assert.equal(query.status, 200, JSON.stringify(query.body));
    assert.ok(query.body.records.every((r: any) => r.fields.find((f: any) => f.fieldId === fieldId).value.state === "unset"));
  } finally { await x.dispose(); }
});


test("quota-deferral preserves the same party intent with zero effects before one eligible retry", async t => {
  let now = Date.now(); const x = await partyLab({ maxRequestsPerMinute: 3, freshnessMs: 120000 }, { now: () => now });
  try {
    await x.approve(); const request = x.request("checkIn", x.snapshot, 1);
    await x.c.request(x.root + "/party-operations", request);
    const queued = await eventually(() => x.get(request.operationId), (r) => r.body.items?.[0].code === "SOURCE_USAGE_LIMIT");
    assert.equal(queued.body.items[0].status, "localaccepted"); assert.equal((await x.control()).partyEffects.length, 0);
    now += 61000;
    // Ingestion can hold the source when the quota window opens. Let the injected
    // clock advance with polling so its bounded SOURCE_BUSY retry becomes due.
    const confirmed = await eventually(() => { now += 10; return x.get(request.operationId); }, (r) => r.body.outcome === "confirmed").catch(async error => {
      const inspection = await x.control();
      t.diagnostic(JSON.stringify({ now, receipt: (await x.get(request.operationId)).body, effects: inspection.partyEffects, operations: inspection.partyOperations }));
      throw error;
    });
    assert.deepEqual(confirmed.body.groups, queued.body.groups);
    assert.equal((await x.control()).partyEffects.length, 1); assert.equal((await x.control()).partyOperations.length, 1);
  } finally { await x.dispose(); }
});

test("an expired source during held party preflight cannot dispatch until authoritative refresh", async () => {
  let now = Date.now(); const x = await partyLab({ freshnessMs: 1000 }, { now: () => now });
  try {
    await x.approve(); await x.control({ holdPartyLookup: true });
    const request = x.request("checkIn", x.snapshot, 1); await x.c.request(x.root + "/party-operations", request);
    await eventually(x.control, (i: any) => i.heldPartyLookups === 1);
    now += 1100; await x.control({ releasePartyLookups: true });
    const queued = await eventually(() => x.get(request.operationId), (r) => r.body.items?.[0].code === "SOURCE_STALE");
    assert.equal(queued.body.items[0].status, "localaccepted"); assert.equal((await x.control()).partyEffects.length, 0);
    assert.equal((await x.c.request(x.root + "/connections/" + x.connection.id + "/sync", {})).status, 200);
    const confirmed = await eventually(() => x.get(request.operationId), (r) => r.body.outcome === "confirmed");
    assert.deepEqual(confirmed.body.groups, queued.body.groups); assert.equal((await x.control()).partyEffects.length, 1);
  } finally { await x.control({ releasePartyLookups: true }); await x.dispose(); }
});

test("temporary party dispatch pause retains original unsent work until explicit resume", async () => {
  const x = await partyLab();
  try {
    await x.approve(); await x.control({ holdPartyLookup: true });
    const request = x.request("checkIn", x.snapshot, 1); await x.c.request(x.root + "/party-operations", request);
    await eventually(x.control, (i: any) => i.heldPartyLookups === 1);
    assert.equal((await x.c.request(x.root + "/connections/" + x.connection.id + "/pause", { dispatchPaused: true })).status, 200);
    await x.control({ releasePartyLookups: true });
    const queued = await eventually(() => x.get(request.operationId), (r) => r.body.items?.[0].code === "SOURCE_DISPATCH_PAUSED");
    assert.equal(queued.body.items[0].status, "localaccepted"); assert.equal((await x.control()).partyEffects.length, 0);
    assert.equal((await x.c.request(x.root + "/connections/" + x.connection.id + "/pause", { dispatchPaused: false })).status, 200);
    const confirmed = await eventually(() => x.get(request.operationId), (r) => r.body.outcome === "confirmed");
    assert.deepEqual(confirmed.body.groups, queued.body.groups); assert.equal((await x.control()).partyEffects.length, 1);
  } finally { await x.control({ releasePartyLookups: true }); await x.dispose(); }
});

for (const mismatch of ["entitlement passenger", "entitlement segment", "segment passenger", "segment flight", "missing segment", "flight scope", "acceptance scope", "deleted acceptance"] as const) test("public admission and independent provider reject " + mismatch, async () => {
  const x = await partyLab({ airlines: ["LAB", "ALT"], stations: ["JFK", "LAX"] }, { scope: { airlines: ["LAB", "ALT"], stations: ["JFK", "LAX"] } });
  try {
    const action = ["acceptance scope", "deleted acceptance"].includes(mismatch) ? "board" : "checkIn";
    await x.approve(action);
    const records = (await x.control()).records;
    const id = mismatch.startsWith("entitlement") ? "party-entitlement-1" : mismatch.startsWith("segment") || mismatch === "missing segment" ? "party-segment-1" : mismatch === "flight scope" ? "LAB102-2026-10-04-JFK-LAX" : "acceptance-party-leg-1";
    const invalid = records.find((record: any) => record.externalId === id);
    invalid.revision++;
    if (mismatch === "entitlement passenger") invalid.data.passengerId = "party-passenger-2";
    if (mismatch === "entitlement segment") invalid.data.itinerarySegmentId = "party-segment-2";
    if (mismatch === "segment passenger") invalid.data.passengerId = "party-passenger-2";
    if (mismatch === "segment flight") invalid.data.operatingLegId = "different-flight";
    if (mismatch === "missing segment" || mismatch === "deleted acceptance") invalid.deleted = true;
    if (mismatch === "flight scope" || mismatch === "acceptance scope") { invalid.airline = "ALT"; invalid.station = "LAX"; }
    if (mismatch === "flight scope") { invalid.data.operatingCarrier = "ALT"; invalid.data.departureStation = "LAX"; }
    if (action === "board") invalid.data.status = "accepted";
    await x.control({ record: invalid });
    assert.equal((await x.c.request(x.root + "/connections/" + x.connection.id + "/sync", {})).status, 200);
    const snapshot = (await x.c.request(x.root + "/snapshot")).body;
    const request = x.request(action, snapshot, 1);
    const refused = await x.c.request(x.root + "/party-operations", request);
    assert.equal(refused.status, mismatch === "flight scope" ? 409 : 422, JSON.stringify(refused.body));
    assert.ok(["PARTY_REQUIRED_FACT_UNAVAILABLE", "PARTY_TARGET_UNRESOLVED"].includes(refused.body.error.code));
    assert.equal((await x.control()).partyOperations.length, 0);
    const intent = { action, items: [{ itemId: "independent", externalId: "party-leg-1", operatingLegId: "LAB102-2026-10-04-JFK-LAX", airline: "LAB", station: "JFK", expectedRevision: 1 }] };
    const provider = await fetch(x.base + "/party-commands", { method: "POST", headers: { Authorization: "Bearer source-secret", "Content-Type": "application/json" }, body: JSON.stringify({ ...intent, operationId: randomUUID(), requestHash: createHash("sha256").update(canonical(intent)).digest("hex") }) });
    assert.equal(provider.status, 200);
    const result = await provider.json();
    assert.equal(result.items[0].status, "rejected", JSON.stringify(result));
    assert.equal(result.items[0].code, "PROVIDER_PRECONDITION_FAILED");
    assert.equal((await x.control()).partyEffects.length, 0);
  } finally { await x.dispose(); }
});

for (const mismatch of ["entitlement kind", "deleted entitlement", "segment kind", "passenger kind", "flight kind", "acceptance kind", "acceptance passenger leg"] as const) test("independent provider checks " + mismatch + " before effects", async () => {
  const x = await sourceProvider();
  try {
    await x.control({ fixture: "party-passengers" });
    const records = (await x.control()).records;
    const id = mismatch.startsWith("entitlement") || mismatch === "deleted entitlement" ? "party-entitlement-1" : mismatch.startsWith("segment") ? "party-segment-1" : mismatch.startsWith("passenger") ? "party-passenger-1" : mismatch.startsWith("flight") ? "LAB102-2026-10-04-JFK-LAX" : "acceptance-party-leg-1";
    const invalid = records.find((record: any) => record.externalId === id);
    invalid.revision++;
    if (mismatch.endsWith("kind")) invalid.kind = "reservation";
    if (mismatch === "deleted entitlement") invalid.deleted = true;
    if (mismatch === "acceptance passenger leg") invalid.data.passengerLegId = "party-leg-2";
    if (mismatch.startsWith("acceptance")) invalid.data.status = "accepted";
    await x.control({ record: invalid });
    const intent = { action: mismatch.startsWith("acceptance") ? "board" : "checkIn", items: [{ itemId: "independent", externalId: "party-leg-1", operatingLegId: "LAB102-2026-10-04-JFK-LAX", airline: "LAB", station: "JFK", expectedRevision: 1 }] };
    const response = await fetch(x.base + "/party-commands", { method: "POST", headers: { Authorization: "Bearer source-secret", "Content-Type": "application/json" }, body: JSON.stringify({ ...intent, operationId: randomUUID(), requestHash: createHash("sha256").update(canonical(intent)).digest("hex") }) });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).items[0].status, "rejected");
    assert.equal((await x.control()).partyEffects.length, 0);
  } finally { await x.dispose(); }
});

test("optional leg and segment links remain optional when the exact traveller and journey are established", async () => {
  const x = await partyLab();
  try {
    await x.approve();
    const records = (await x.control()).records;
    const leg = records.find((record: any) => record.externalId === "party-leg-1"), segment = records.find((record: any) => record.externalId === "party-segment-1");
    leg.revision++; segment.revision++;
    delete leg.data.itinerarySegmentId; delete leg.data.reservationId; delete segment.data.passengerId;
    await x.control({ record: leg }); await x.control({ record: segment });
    assert.equal((await x.c.request(x.root + "/connections/" + x.connection.id + "/sync", {})).status, 200);
    const snapshot = (await x.c.request(x.root + "/snapshot")).body;
    const request = x.request("checkIn", snapshot, 1);
    assert.equal((await x.c.request(x.root + "/party-operations", request)).status, 202);
    assert.equal((await eventually(() => x.get(request.operationId), (result) => result.body.resolution === "resolved")).body.outcome, "confirmed");
    assert.equal((await x.control()).partyEffects.length, 1);
  } finally { await x.dispose(); }
});

for (const action of ["checkIn", "board"] as const) test("new " + action + " intents cannot repeat an established effect while original recovery remains available", async () => {
  const x = await partyLab();
  try {
    await x.approve(); await x.approve("board");
    const checkIn = x.request("checkIn", x.snapshot, 1);
    await x.c.request(x.root + "/party-operations", checkIn);
    await eventually(() => x.get(checkIn.operationId), (result) => result.body.outcome === "confirmed");
    await x.c.request(x.root + "/connections/" + x.connection.id + "/sync", {});
    let fresh = (await x.c.request(x.root + "/snapshot")).body;
    let original = checkIn;
    if (action === "board") {
      original = x.request("board", fresh, 1);
      await x.c.request(x.root + "/party-operations", original);
      await eventually(() => x.get(original.operationId), (result) => result.body.outcome === "confirmed");
      await x.c.request(x.root + "/connections/" + x.connection.id + "/sync", {});
      fresh = (await x.c.request(x.root + "/snapshot")).body;
    }
    const before = await x.control(), code = action === "checkIn" ? "ALREADY_ACCEPTED" : "ALREADY_BOARDED";
    const repeated = await x.c.request(x.root + "/party-operations", x.request(action, fresh, 1));
    assert.equal(repeated.status, 409, JSON.stringify(repeated.body));
    assert.equal(repeated.body.error.code, code);
    assert.equal((await x.c.request(x.root + "/party-operations", original)).body.outcome, "confirmed");
    assert.equal((await x.get(original.operationId)).body.outcome, "confirmed");
    assert.deepEqual((await x.control()).partyEffects, before.partyEffects);
    assert.deepEqual((await x.control()).records, before.records);
  } finally { await x.dispose(); }
});

for (const action of ["checkIn", "board"] as const) test("independent provider prevents repeated " + action + " writes under a fresh key", async () => {
  const x = await sourceProvider();
  try {
    await x.control({ fixture: "party-passengers" });
    const send = async (action: string, revision: number, operationId = randomUUID()) => {
      const intent = { action, items: [{ itemId: "one", externalId: "party-leg-1", operatingLegId: "LAB102-2026-10-04-JFK-LAX", airline: "LAB", station: "JFK", expectedRevision: revision }] };
      const response = await fetch(x.base + "/party-commands", { method: "POST", headers: { Authorization: "Bearer source-secret", "Content-Type": "application/json" }, body: JSON.stringify({ ...intent, operationId, requestHash: createHash("sha256").update(canonical(intent)).digest("hex") }) });
      assert.equal(response.status, 200);
      return response.json();
    };
    const originalId = randomUUID();
    let original = await send("checkIn", 1, action === "checkIn" ? originalId : randomUUID());
    let revision = 1;
    if (action === "board") { original = await send("board", 2, originalId); revision = 2; }
    assert.equal(original.items[0].status, "confirmed");
    const before = await x.control(), passenger = before.records.find((record: any) => record.externalId === "party-leg-1");
    const duplicate = await send(action, passenger.revision);
    assert.equal(duplicate.items[0].status, "rejected");
    assert.equal(duplicate.items[0].code, action === "checkIn" ? "ALREADY_ACCEPTED" : "ALREADY_BOARDED");
    assert.deepEqual(await send(action, revision, originalId), original);
    const after = await x.control();
    assert.deepEqual(after.partyEffects, before.partyEffects);
    assert.deepEqual(after.records, before.records);
  } finally { await x.dispose(); }
});

for (const action of ["checkIn", "board"] as const) test("original unknown " + action + " evidence remains recoverable after source synchronization", async () => {
  const x = await partyLab();
  try {
    await x.approve(); await x.approve("board");
    const checkIn = x.request("checkIn", x.snapshot, 1);
    if (action === "board") {
      await x.c.request(x.root + "/party-operations", checkIn);
      await eventually(() => x.get(checkIn.operationId), (result) => result.body.outcome === "confirmed");
      await x.c.request(x.root + "/connections/" + x.connection.id + "/sync", {});
    }
    const fresh = (await x.c.request(x.root + "/snapshot")).body;
    const request = x.request(action, fresh, 1);
    await x.control({ partyLoseReply: true });
    await x.c.request(x.root + "/party-operations", request);
    await eventually(x.control, (inspection: any) => inspection.partyEffects.length === (action === "board" ? 2 : 1));
    const durable = new DatabaseSync(x.h.databasePath, { readOnly: true });
    try {
      await eventually(async () => JSON.parse((durable.prepare("SELECT value FROM party_operations WHERE operation_id=?").get(request.operationId) as { value: string }).value), (saved) => saved.receipt.items[0].status === "unknown");
    } finally { durable.close(); }
    await x.c.request(x.root + "/connections/" + x.connection.id + "/sync", {});
    const recovered = await eventually(() => x.get(request.operationId), (result) => result.body.outcome === "confirmed");
    assert.equal(recovered.body.items[0].status, "confirmed");
    assert.equal((await x.control()).partyEffects.length, action === "board" ? 2 : 1);
  } finally { await x.dispose(); }
});

for (const action of ["checkIn", "board"] as const) test("a completed " + action + " fact prevents deferred unsent duplicate dispatch", async (t) => {
  // Drive polling after the manual request budget and changed facts are established.
  t.mock.timers.enable({ apis: ["setInterval"] });
  let now = Date.now();
  const x = await partyLab({ maxRequestsPerMinute: 3, freshnessMs: 120000 }, { now: () => now });
  try {
    await x.approve(); await x.approve("board");
    if (action === "board") {
      const acceptance = (await x.control()).records.find((record: any) => record.externalId === "acceptance-party-leg-1");
      acceptance.revision++; acceptance.data.status = "accepted"; acceptance.data.acceptedAt = "2026-10-04T11:00:00.000Z";
      await x.control({ record: acceptance });
      now += 61000;
      assert.equal((await x.c.request(x.root + "/connections/" + x.connection.id + "/sync", {})).status, 200);
      assert.equal((await x.c.request(x.root + "/connections/" + x.connection.id + "/sync", {})).status, 200);
      assert.equal((await x.c.request(x.root + "/connections/" + x.connection.id + "/sync", {})).status, 200);
    }
    const fresh = (await x.c.request(x.root + "/snapshot")).body, request = x.request(action, fresh, 1);
    assert.equal((await x.c.request(x.root + "/party-operations", request)).status, 202);
    await eventually(() => x.get(request.operationId), (result) => result.body.items?.[0].code === "SOURCE_USAGE_LIMIT");
    assert.equal((await x.c.request(x.root + "/connections/" + x.connection.id + "/pause", { dispatchPaused: true })).status, 200);
    const before = await x.control(), externalId = (action === "checkIn" ? "acceptance-" : "boarding-") + "party-leg-1";
    const changed = before.records.find((record: any) => record.externalId === externalId);
    changed.revision++; changed.data.status = action === "checkIn" ? "accepted" : "boarded";
    changed.data[action === "checkIn" ? "acceptedAt" : "boardedAt"] = "2026-10-04T11:30:00.000Z";
    await x.control({ record: changed });
    now += 61000;
    assert.equal((await x.c.request(x.root + "/connections/" + x.connection.id + "/sync", {})).status, 200);
    const synchronized = await x.control();
    assert.equal((await x.c.request(x.root + "/connections/" + x.connection.id + "/pause", { dispatchPaused: false })).status, 200);
    t.mock.timers.tick(250);
    const rejected = await eventually(() => x.get(request.operationId), (result) => result.body.resolution === "resolved");
    assert.equal(rejected.body.outcome, "rejected");
    assert.equal(rejected.body.items[0].code, action === "checkIn" ? "ALREADY_ACCEPTED" : "ALREADY_BOARDED");
    const after = await x.control();
    assert.deepEqual(after.partyEffects, before.partyEffects);
    assert.deepEqual(after.records, synchronized.records);
    assert.equal(after.partyOperations.length, before.partyOperations.length);
  } finally { await x.dispose(); }
});

for (const action of ["checkIn", "board"] as const) test("an older pending " + action + " cannot overwrite a later established effect", async () => {
  const x = await sourceProvider();
  try {
    await x.control({ fixture: "party-passengers" });
    const send = async (action: string, revision: number) => {
      const intent = { action, items: [{ itemId: "one", externalId: "party-leg-1", operatingLegId: "LAB102-2026-10-04-JFK-LAX", airline: "LAB", station: "JFK", expectedRevision: revision }] };
      const response = await fetch(x.base + "/party-commands", { method: "POST", headers: { Authorization: "Bearer source-secret", "Content-Type": "application/json" }, body: JSON.stringify({ ...intent, operationId: randomUUID(), requestHash: createHash("sha256").update(canonical(intent)).digest("hex") }) });
      assert.equal(response.status, 200);
      return response.json();
    };
    if (action === "board") assert.equal((await send("checkIn", 1)).items[0].status, "confirmed");
    await x.control({ partyBehavior: { one: "pending" } });
    const original = await send(action, action === "board" ? 2 : 1);
    assert.equal(original.items[0].status, "accepted");
    await x.control({ partyBehavior: {} });
    assert.equal((await send(action, action === "board" ? 2 : 1)).items[0].status, "confirmed");
    const before = await x.control();
    await x.control({ resolvePartyOperation: { operationId: original.operationId } });
    const after = await x.control(), resolved = after.partyOperations.find((operation: any) => operation.request.operationId === original.operationId).result;
    assert.equal(resolved.items[0].status, "rejected");
    assert.equal(resolved.items[0].code, action === "checkIn" ? "ALREADY_ACCEPTED" : "ALREADY_BOARDED");
    assert.deepEqual(after.partyEffects, before.partyEffects);
    assert.deepEqual(after.records, before.records);
  } finally { await x.dispose(); }
});

for (const action of ["checkIn", "board"] as const) for (const variant of ["live", "foreign airline", "foreign station", "wrong passenger", "deleted", "wrong kind", "pending"] as const) test("provider " + action + " resolves alternate fact IDs by relationship: " + variant, async () => {
  const x = await sourceProvider();
  try {
    await x.control({ fixture: "party-passengers" });
    const send = async (action: string, revision: number) => {
      const intent = { action, items: [{ itemId: "one", externalId: "party-leg-1", operatingLegId: "LAB102-2026-10-04-JFK-LAX", airline: "LAB", station: "JFK", expectedRevision: revision }] };
      const response = await fetch(x.base + "/party-commands", { method: "POST", headers: { Authorization: "Bearer source-secret", "Content-Type": "application/json" }, body: JSON.stringify({ ...intent, operationId: randomUUID(), requestHash: createHash("sha256").update(canonical(intent)).digest("hex") }) });
      assert.equal(response.status, 200); return response.json();
    };
    if (action === "board") assert.equal((await send("checkIn", 1)).items[0].status, "confirmed");
    let original: any;
    if (variant === "pending") { await x.control({ partyBehavior: { one: "pending" } }); original = await send(action, action === "board" ? 2 : 1); assert.equal(original.items[0].status, "accepted"); }
    const kind = action === "checkIn" ? "acceptance" : "boarding", records = (await x.control()).records;
    const alternate = { ...records.find((record: any) => record.externalId === kind + "-party-leg-1"), externalId: "alternate-authoritative-fact", revision: 1, data: { passengerLegId: variant === "wrong passenger" ? "party-leg-2" : "party-leg-1", status: action === "checkIn" ? "accepted" : "boarded", [action === "checkIn" ? "acceptedAt" : "boardedAt"]: "2026-10-04T11:30:00.000Z" } };
    if (variant === "foreign airline") alternate.airline = "ALT";
    if (variant === "foreign station") alternate.station = "LAX";
    if (variant === "deleted") alternate.deleted = true;
    if (variant === "wrong kind") alternate.kind = "reservation";
    await x.control({ record: alternate });
    const before = await x.control();
    let result: any;
    if (variant === "pending") { await x.control({ resolvePartyOperation: { operationId: original.operationId } }); result = (await x.control()).partyOperations.find((operation: any) => operation.request.operationId === original.operationId).result; }
    else result = await send(action, action === "board" ? 2 : 1);
    const blocked = variant === "live" || variant === "pending";
    assert.equal(result.items[0].status, blocked ? "rejected" : "confirmed");
    if (blocked) {
      assert.equal(result.items[0].code, action === "checkIn" ? "ALREADY_ACCEPTED" : "ALREADY_BOARDED");
      const after = await x.control(); assert.deepEqual(after.partyEffects, before.partyEffects); assert.deepEqual(after.records, before.records);
    }
  } finally { await x.dispose(); }
});

test("independent boarding accepts exact authoritative acceptance under an alternate fact ID", async () => {
  const x = await sourceProvider();
  try {
    await x.control({ fixture: "party-passengers" });
    const acceptance = (await x.control()).records.find((record: any) => record.externalId === "acceptance-party-leg-1");
    await x.control({ record: { ...acceptance, externalId: "alternate-acceptance", data: { passengerLegId: "party-leg-1", status: "accepted", acceptedAt: "2026-10-04T11:00:00.000Z" } } });
    const intent = { action: "board", items: [{ itemId: "one", externalId: "party-leg-1", operatingLegId: "LAB102-2026-10-04-JFK-LAX", airline: "LAB", station: "JFK", expectedRevision: 1 }] };
    const response = await fetch(x.base + "/party-commands", { method: "POST", headers: { Authorization: "Bearer source-secret", "Content-Type": "application/json" }, body: JSON.stringify({ ...intent, operationId: randomUUID(), requestHash: createHash("sha256").update(canonical(intent)).digest("hex") }) });
    assert.equal((await response.json()).items[0].status, "confirmed");
    assert.equal((await x.control()).partyEffects.length, 1);
  } finally { await x.dispose(); }
});
