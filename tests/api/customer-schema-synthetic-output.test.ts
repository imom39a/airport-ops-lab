import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "./helpers.js";
import { customerProjectionSchema } from "../../packages/contracts/src/customer-schema.js";
import { sourceIdentity } from "../../apps/service/src/integrations/adapters/index.js";
import { eventually } from "../support/source-lab.js";

const committed = (reply: any) => assert.equal(reply.body.outcome?.status, "committed", JSON.stringify(reply.body));
test("synthetic bag-tag output references its issued tag document and exact passenger flight independently of acceptance and loading", async () => {
  const h = await harness();
  try {
    const c = await h.client(); await c.staff();
    const tenant = (await c.request("/platform/tenants", { name: "Synthetic output tenant" })).body;
    const workspace = (await c.request(`/platform/tenants/${tenant.id}/workspaces`, { name: "Synthetic output desk", mode: "demo", airlines: ["LAB"], stations: ["JFK"] })).body;
    const actorId = (await c.request("/session")).body.actorId, base = `/platform/workspaces/${workspace.id}`, root = base + "/customer-schema";
    assert.equal((await c.request(base + "/grants", { actorId, role: "facilitator", airlines: ["LAB"], stations: ["JFK"] })).status, 201);
    assert.equal((await c.request(root + "/grants", { actorId, permissions: ["schema.preview"], airlines: ["LAB"], stations: ["JFK"] })).status, 201);
    const created = await c.request("/runs", { preset: "normal", kind: "staff", workspaceId: workspace.id });
    assert.equal(created.status, 201); c.runId = created.body.runId; await c.register();
    let snapshot = await c.snapshot();
    const passenger = snapshot.state.passengerLegs.find(p => p.flightLegId !== snapshot.state.flights[0]!.id && !p.hold && snapshot.state.coupons.find(c => c.id === p.couponId)?.status === "usable" && !snapshot.state.bags.some(b => b.passengerLegId === p.id && b.accepted))!;
    assert.ok(passenger, "The fixture has an eligible traveller on another operating flight.");
    if (!passenger.accepted) {
      if (!passenger.seat) { const coupon = snapshot.state.coupons.find(c => c.id === passenger.couponId)!; const seat = snapshot.state.seats.find(s => s.flightLegId === passenger.flightLegId && s.cabin === coupon.cabin && !s.passengerLegId)!; committed(await c.seat(passenger.id, seat.label)); }
      committed(await c.accept(passenger.id));
    }
    snapshot = await c.snapshot();
    const accepted = snapshot.state.passengerLegs.find(p => p.id === passenger.id)!;
    committed(await c.command("acceptBag", { passengerLegId: passenger.id, weightKg: 18, deviceId: "lobby-tag-1" }, { passengerLegRevision: accepted.revision }));
    snapshot = await c.snapshot();
    const bag = snapshot.state.bags.find(b => b.passengerLegId === passenger.id)!, bagJob = snapshot.state.printJobs.find(j => j.documentKind === "bag" && j.documentId === bag.id)!;
    const boardingPass = snapshot.state.boardingDocuments.find(d => d.passengerLegId === passenger.id)!;
    committed(await c.command("printDocument", { documentId: boardingPass.id, documentKind: "pass", deviceId: "lobby-pass-1" }, { documentRevision: boardingPass.revision }));
    const query = async (kind: string) => {
      // The fixture spans more than one hundred passenger legs. Follow the
      // bounded pages; a background output completion requires a fresh view.
      for (let attempt = 0; attempt < 5; attempt++) {
        const records: ReturnType<typeof customerProjectionSchema.parse>["records"] = [];
        let cursor: string | undefined;
        let replaced = false;
        do {
          const reply = await c.request(`${root}/query?runId=${c.runId}`, { contractVersion: 1, kind, fields: { required: [], optional: [] }, filters: [], sorts: [], limit: 100, ...(cursor ? { cursor } : {}), reader: { versions: [1], features: [] } });
          if (reply.status === 409 && reply.body.error.code === "VIEW_REPLACEMENT_REQUIRED") { replaced = true; break; }
          assert.equal(reply.status, 200, JSON.stringify(reply.body));
          const projection = customerProjectionSchema.parse(reply.body);
          records.push(...projection.records); cursor = projection.nextCursor ?? undefined;
        } while (cursor);
        if (!replaced) return records.map(row => row.record);
      }
      throw new Error("Synthetic output view did not stabilize within five attempts.");
    };
    const id = (kind: any, externalId: string) => sourceIdentity(tenant.id, `synthetic:${c.runId}`, kind, externalId);
    const outputs = await query("output"), documents = await query("document"), legs = await query("passengerLeg"), flights = await query("flightLeg");
    const output = outputs.find(r => r.id === id("output", bagJob.id))!;
    assert.ok(output && output.kind === "output");
    const document = documents.find(r => r.id === output.relationships.documentId?.id);
    assert.ok(document && document.kind === "document", "The bag output must reference an actual issued logical document.");
    assert.equal(document.data.documentType, "bag-tag"); assert.equal(document.data.status, "issued");
    assert.equal(document.data.issuedAt, bagJob.requestedAt);
    const leg = legs.find(r => r.id === document.relationships.passengerLegId?.id)!;
    assert.equal(leg.id, id("passengerLeg", passenger.id));
    const flight = flights.find(r => r.id === leg.relationships.operatingLegId?.id)!;
    assert.equal(flight.id, id("flightLeg", passenger.flightLegId)); assert.notEqual(flight.id, id("flightLeg", snapshot.state.flights[0]!.id));
    const passOutput = outputs.find(r => r.kind === "output" && r.data.documentId === boardingPass.id)!;
    assert.ok(passOutput); assert.equal(documents.find(r => r.id === passOutput.relationships.documentId?.id)?.id, id("document", boardingPass.id));
    const projectedBag = (await query("bag")).find(r => r.id === id("bag", bag.id))!;
    const loading = (await query("loading")).find(r => r.relationships.bagId?.id === projectedBag.id)!;
    assert.ok(projectedBag.kind === "bag" && loading.kind === "loading");
    assert.equal(projectedBag.data.acceptanceStatus, "accepted"); assert.equal(loading.data.status, "not-loaded");
    await eventually(() => c.snapshot(), s => s.state.printJobs.find(j => j.id === bagJob.id)?.state === "succeeded");
    const settled = (await query("output")).find(r => r.id === id("output", bagJob.id))!;
    assert.ok(settled.kind === "output"); assert.equal(settled.data.status, "acknowledged"); assert.equal(settled.relationships.documentId?.id, document.id);
    snapshot = await c.snapshot();
    const originalBag = snapshot.state.bags.find(b => b.id === bag.id)!;
    committed(await c.command("reprintDocument", { documentId: bag.id, documentKind: "bag", deviceId: "lobby-tag-1" }, { documentRevision: originalBag.revision }));
    assert.equal((await query("document")).filter(r => r.kind === "document" && r.data.documentType === "bag-tag" && r.relationships.passengerLegId?.id === leg.id).length, 1);
    assert.equal((await query("output")).filter(r => r.relationships.documentId?.id === document.id).length, 2);
    const reprintedLoading = (await query("loading")).find(r => r.kind === "loading" && r.relationships.bagId?.id === projectedBag.id)!;
    assert.ok(reprintedLoading.kind === "loading"); assert.equal(reprintedLoading.data.status, "not-loaded");
  } finally { await h.dispose(); }
});
