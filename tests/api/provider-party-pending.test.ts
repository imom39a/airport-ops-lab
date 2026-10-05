import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { canonical } from "../../apps/service/src/auth.js";
import { sourceProvider } from "../support/source-lab.js";

const flightId = "LAB102-2026-10-04-JFK-LAX";
function partyRequest(action: "checkIn" | "board", revision: number, count = 1) {
  const intent = { action, items: Array.from({ length: count }, (_, n) => ({ itemId: "item-" + (n + 1), externalId: "party-leg-" + (n + 1), operatingLegId: flightId, airline: "LAB", station: "JFK", expectedRevision: revision })) };
  return { ...intent, operationId: randomUUID(), requestHash: createHash("sha256").update(canonical(intent)).digest("hex") };
}
async function send(base: string, request: ReturnType<typeof partyRequest>) {
  const response = await fetch(base + "/party-commands", { method: "POST", headers: { Authorization: "Bearer source-secret", "Content-Type": "application/json" }, body: JSON.stringify(request) });
  assert.equal(response.status, 200);
  return response.json();
}
async function lookup(base: string, operationId: string) {
  const response = await fetch(base + "/party-operations/" + operationId, { headers: { Authorization: "Bearer source-secret" } });
  assert.equal(response.status, 200);
  return response.json();
}

const invalidFacts: { name: string; id: string; change(record: any): void; boardOnly?: boolean }[] = [
  { name: "deleted passenger leg", id: "party-leg-1", change: (r) => { r.deleted = true; } },
  { name: "wrong passenger leg kind", id: "party-leg-1", change: (r) => { r.kind = "reservation"; } },
  { name: "stale passenger revision", id: "party-leg-1", change: (r) => { r.revision++; } },
  { name: "mismatched passenger flight", id: "party-leg-1", change: (r) => { r.data.operatingLegId = "other-flight"; } },
  { name: "missing entitlement link", id: "party-leg-1", change: (r) => { delete r.data.entitlementId; } },
  { name: "missing traveller", id: "party-leg-1", change: (r) => { r.data.passengerId = "missing-traveller"; } },
  { name: "mismatched optional segment link", id: "party-leg-1", change: (r) => { r.data.itinerarySegmentId = "other-segment"; } },
  { name: "mismatched reservation", id: "party-leg-1", change: (r) => { r.data.reservationId = "other-reservation"; } },
  { name: "deleted entitlement", id: "party-entitlement-1", change: (r) => { r.deleted = true; } },
  { name: "wrong entitlement kind", id: "party-entitlement-1", change: (r) => { r.kind = "reservation"; } },
  { name: "invalid entitlement status", id: "party-entitlement-1", change: (r) => { r.data.status = "void"; } },
  { name: "mismatched entitlement traveller", id: "party-entitlement-1", change: (r) => { r.data.passengerId = "party-passenger-2"; } },
  { name: "missing itinerary segment", id: "party-entitlement-1", change: (r) => { r.data.itinerarySegmentId = "missing-segment"; } },
  { name: "foreign entitlement scope", id: "party-entitlement-1", change: (r) => { r.airline = "ALT"; } },
  { name: "deleted segment", id: "party-segment-1", change: (r) => { r.deleted = true; } },
  { name: "wrong segment kind", id: "party-segment-1", change: (r) => { r.kind = "reservation"; } },
  { name: "mismatched segment flight", id: "party-segment-1", change: (r) => { r.data.operatingLegId = "other-flight"; } },
  { name: "mismatched segment traveller", id: "party-segment-1", change: (r) => { r.data.passengerId = "party-passenger-2"; } },
  { name: "deleted traveller", id: "party-passenger-1", change: (r) => { r.deleted = true; } },
  { name: "wrong traveller kind", id: "party-passenger-1", change: (r) => { r.kind = "reservation"; } },
  { name: "deleted flight", id: flightId, change: (r) => { r.deleted = true; } },
  { name: "wrong flight kind", id: flightId, change: (r) => { r.kind = "reservation"; } },
  { name: "foreign flight station", id: flightId, change: (r) => { r.station = "LAX"; } },
  { name: "missing dated flight identity", id: flightId, change: (r) => { delete r.data.originDate; } },
  { name: "deleted acceptance", id: "acceptance-party-leg-1", boardOnly: true, change: (r) => { r.deleted = true; } },
  { name: "wrong acceptance kind", id: "acceptance-party-leg-1", boardOnly: true, change: (r) => { r.kind = "reservation"; } },
  { name: "mismatched acceptance leg", id: "acceptance-party-leg-1", boardOnly: true, change: (r) => { r.data.passengerLegId = "party-leg-2"; } },
  { name: "foreign acceptance scope", id: "acceptance-party-leg-1", boardOnly: true, change: (r) => { r.station = "LAX"; } },
  { name: "missing accepted status", id: "acceptance-party-leg-1", boardOnly: true, change: (r) => { r.data.status = "not-accepted"; } },
];

for (const action of ["checkIn", "board"] as const) for (const invalid of invalidFacts.filter((fact) => action === "board" || !fact.boardOnly)) test("pending provider " + action + " revalidates " + invalid.name + " before completion", async () => {
  const x = await sourceProvider();
  try {
    await x.control({ fixture: "party-passengers" });
    if (action === "board") assert.equal((await send(x.base, partyRequest("checkIn", 1))).items[0].status, "confirmed");
    await x.control({ partyBehavior: { "item-1": "pending" } });
    const request = partyRequest(action, action === "board" ? 2 : 1), original = await send(x.base, request);
    assert.equal(original.items[0].status, "accepted");
    assert.deepEqual(await send(x.base, request), original);
    const record = (await x.control()).records.find((r: any) => r.externalId === invalid.id);
    invalid.change(record);
    await x.control({ record });
    const before = await x.control();
    await x.control({ resolvePartyOperation: { operationId: request.operationId } });
    const resolved = await lookup(x.base, request.operationId);
    assert.deepEqual(resolved, { ...original, items: [{ ...original.items[0], status: "rejected", code: "PROVIDER_PRECONDITION_FAILED" }] });
    assert.deepEqual(await send(x.base, request), resolved);
    await x.control({ resolvePartyOperation: { operationId: request.operationId } });
    const after = await x.control();
    assert.deepEqual(after.partyEffects, before.partyEffects);
    assert.deepEqual(after.records, before.records);
    assert.deepEqual(after.partyOperations.find((operation: any) => operation.request.operationId === request.operationId).request, request);
    assert.deepEqual(await lookup(x.base, request.operationId), resolved);
  } finally { await x.dispose(); }
});

for (const action of ["checkIn", "board"] as const) test("pending provider " + action + " preserves mixed resolution and one healthy completion across original retries", async () => {
  const x = await sourceProvider();
  try {
    await x.control({ fixture: "party-passengers" });
    if (action === "board") assert.ok((await send(x.base, partyRequest("checkIn", 1, 3))).items.every((item: any) => item.status === "confirmed"));
    await x.control({ partyBehavior: { "item-1": "pending", "item-2": "pending", "item-3": "reject" } });
    const request = partyRequest(action, action === "board" ? 2 : 1, 3), original = await send(x.base, request);
    assert.deepEqual(original.items.map((item: any) => item.status), ["accepted", "accepted", "rejected"]);
    const entitlement = (await x.control()).records.find((record: any) => record.externalId === "party-entitlement-1");
    await x.control({ record: { ...entitlement, deleted: true } });
    const before = await x.control();
    await x.control({ resolvePartyOperation: { operationId: request.operationId, itemIds: ["item-1"] } });
    const partial = await lookup(x.base, request.operationId);
    assert.deepEqual(partial.items.map((item: any) => item.status), ["rejected", "accepted", "rejected"]);
    assert.equal(partial.items[0].code, "PROVIDER_PRECONDITION_FAILED");
    assert.deepEqual((await x.control()).partyEffects, before.partyEffects);
    assert.deepEqual(await send(x.base, request), partial);
    await x.control({ resolvePartyOperation: { operationId: request.operationId } });
    const resolved = await lookup(x.base, request.operationId);
    assert.equal(resolved.operationId, original.operationId);
    assert.equal(resolved.requestHash, original.requestHash);
    assert.deepEqual(resolved.items.map((item: any) => item.status), ["rejected", "confirmed", "rejected"]);
    assert.equal(resolved.items[1].revision, action === "board" ? 3 : 2);
    assert.deepEqual(resolved.items[2], original.items[2]);
    const completed = await x.control();
    assert.deepEqual(completed.partyEffects.slice(before.partyEffects.length), [{ operationId: request.operationId, itemId: "item-2", externalId: "party-leg-2", operatingLegId: flightId, action }]);
    assert.deepEqual(await send(x.base, request), resolved);
    await x.control({ resolvePartyOperation: { operationId: request.operationId } });
    const after = await x.control();
    assert.deepEqual(after.partyEffects, completed.partyEffects);
    assert.deepEqual(after.records, completed.records);
    assert.deepEqual(after.partyOperations.find((operation: any) => operation.request.operationId === request.operationId).request, request);
    assert.deepEqual(await lookup(x.base, request.operationId), resolved);
  } finally { await x.dispose(); }
});
