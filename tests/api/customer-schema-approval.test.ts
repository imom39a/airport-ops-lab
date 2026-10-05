import test from "node:test";
import assert from "node:assert/strict";
import { sourceLab, sourceProfile } from "../support/source-lab.js";

test("action approval uses the target connection environment even when the caller selects another namespace", async () => {
  const x = await sourceLab({ namespace: "sandbox-account", environment: "sandbox", capabilities: ["flight.read"] }, {
    scope: { airlines: ["LAB", "OTH"] },
    profiles: base => [sourceProfile(base, { id: "production", namespace: "production-account", environment: "production", airlines: ["OTH"], capabilities: ["flight.read", "passenger.read", "reservation.read", "entitlement.read", "acceptance.read", "boarding.read", "acceptance.checkIn", "boarding.board", "operation.lookup"] })],
  });
  try {
    await x.create();
    const seed = (await x.control()).records[0];
    await x.control({ record: { ...seed, externalId: "production-flight", airline: "OTH", data: { ...seed.data, operatingCarrier: "OTH" } } });
    const production = await x.create("production");
    const schema = x.root + "/customer-schema";
    const grant = { actorId: x.actorId, permissions: ["source.actions.approve"], airlines: ["LAB", "OTH"], stations: ["JFK"] };
    assert.equal((await x.c.request(schema + "/grants?namespace=sandbox-account", grant)).status, 201);
    const route = x.root + "/connections/" + production.connection.id + "/party-approval?namespace=sandbox-account";
    const denied = await x.c.request(route, { action: "checkIn" });
    assert.equal(denied.status, 403, JSON.stringify(denied.body));
    assert.equal(denied.body.error.code, "SCHEMA_PERMISSION_REQUIRED");
    assert.deepEqual(x.h.store.all("SELECT * FROM source_party_approvals"), []);
    assert.equal((await x.c.request(schema + "/grants?namespace=production-account", { ...grant, airlines: ["OTH"] })).status, 201);
    const approved = await x.c.request(route, { action: "checkIn" });
    assert.equal(approved.status, 201, JSON.stringify(approved.body));
    assert.deepEqual(approved.body.scopes, [{ airline: "OTH", station: "JFK" }]);
    assert.equal((await x.c.request(schema + "/grants/" + x.actorId + "?namespace=production-account", undefined, { method: "DELETE" })).status, 200);
    assert.equal((await x.c.request(route, { action: "board" })).status, 403);
    assert.equal(x.h.store.all("SELECT * FROM source_party_approvals").length, 1);
    assert.deepEqual((await x.control()).partyEffects, []);
  } finally { await x.dispose(); }
});
