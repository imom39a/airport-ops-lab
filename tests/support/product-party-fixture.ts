import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { customerProjectionSchema, type PartyRequest } from "../../packages/contracts/src/index.js";
import { nativeCustomerSchemaFixture } from "./product-customer-schema-fixture.js";

export const partyCapabilities = ["flight.read", "passenger.read", "reservation.read", "entitlement.read", "acceptance.read", "boarding.read", "acceptance.checkIn", "boarding.board", "operation.lookup"];

/** Public named provisioning, exact controlled approval and current passenger revisions. */
export async function nativePartyFixture(t: Parameters<typeof nativeCustomerSchemaFixture>[0], options: NonNullable<Parameters<typeof nativeCustomerSchemaFixture>[1]> & { count?: number } = {}) {
  const { count = 1, ...fixtureOptions } = options;
  const x = await nativeCustomerSchemaFixture(t, { capabilities: partyCapabilities, ...fixtureOptions });
  await x.control({ fixture: "party-passengers" });
  assert.equal((await x.client.request(`${x.sourceRoot}/connections/${x.connection.id}/sync`, {}, { headers: x.headers })).status, 200);
  assert.equal((await x.client.request(`${x.sourceRoot}/grants`, { actorId: x.actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"], capabilities: partyCapabilities }, { headers: x.headers })).status, 201);
  assert.equal((await x.client.request(`${x.root}/grants`, { actorId: x.actorId, permissions: ["schema.preview", "source.actions.approve"], airlines: ["LAB"], stations: ["JFK"] }, { headers: x.headers })).status, 201);
  const read = await x.client.request(`${x.root}/query?namespace=${x.profile.namespace}`, { contractVersion: 1, kind: "passengerLeg", fields: { required: [], optional: [] }, filters: [], sorts: [], limit: 25, reader: { versions: [1], features: [] } }, { headers: x.headers });
  assert.equal(read.status, 200);
  const projection = customerProjectionSchema.parse(read.body);
  assert.equal(projection.records.length, 3);
  assert.equal((await x.client.request(`${x.sourceRoot}/connections/${x.connection.id}/party-approval`, { action: "checkIn" }, { headers: x.headers })).status, 201);
  const request: PartyRequest = { contractVersion: 1, operationId: randomUUID(), action: "checkIn", items: [...projection.records].sort((a, b) => a.record.id.localeCompare(b.record.id)).slice(0, count).map(({ record }) => ({ itemId: record.id, passengerLegId: record.id, expectedRevision: record.revision, input: {} })) };
  return { ...x, request, projection };
}
