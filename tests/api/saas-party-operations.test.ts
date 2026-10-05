import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sourceLab, eventually, gateRequest } from "../support/source-lab.js";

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


test("quota-deferral preserves the same party intent with zero effects before one eligible retry", async () => {
  let now = Date.now(); const x = await partyLab({ maxRequestsPerMinute: 3, freshnessMs: 120000 }, { now: () => now });
  try {
    await x.approve(); const request = x.request("checkIn", x.snapshot, 1);
    await x.c.request(x.root + "/party-operations", request);
    const queued = await eventually(() => x.get(request.operationId), (r) => r.body.items?.[0].code === "SOURCE_USAGE_LIMIT");
    assert.equal(queued.body.items[0].status, "localaccepted"); assert.equal((await x.control()).partyEffects.length, 0);
    now += 61000;
    const confirmed = await eventually(() => x.get(request.operationId), (r) => r.body.outcome === "confirmed");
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
