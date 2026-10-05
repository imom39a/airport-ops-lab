import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { harness } from "./helpers.js";
import { sourceProvider, sourceProfile, provisionSource, gateRequest, eventually } from "../support/source-lab.js";

type Mismatch = "externalId" | "airline" | "station";

// A wire relay supplies wrong but schema-valid entity evidence. The independent
// provider retains its actual original result and effects without modification.
async function correlationLab(mismatch: Mismatch) {
  const source = await sourceProvider();
  let corruptEvidence = true;
  const relay = createServer(async (req, res) => {
    try {
      let body = "";
      for await (const chunk of req) body += chunk.toString();
      const response = await fetch(source.base + req.url, {
        method: req.method,
        headers: { Authorization: "Bearer source-secret", "Content-Type": "application/json" },
        body: req.method === "POST" ? body : undefined,
      });
      const payload = await response.json();
      if (corruptEvidence && payload.status === "confirmed" && payload.record) {
        if (mismatch === "externalId") payload.record.externalId = "OTHER-OPERATING-LEG";
        if (mismatch === "airline") {
          payload.record.airline = "ZZ";
          payload.record.data.operatingCarrier = "ZZ";
        }
        if (mismatch === "station") {
          payload.record.station = "LAX";
          payload.record.data.departureStation = "LAX";
        }
        payload.record.data.gate = "UNRELATED";
      }
      res.writeHead(response.status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    } catch {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "independent-relay-lost-reply" }));
    }
  });
  relay.listen(0, "127.0.0.1");
  await once(relay, "listening");
  const address = relay.address();
  assert.ok(address && typeof address !== "string");
  const h = await harness({ integrationProfiles: [sourceProfile(`http://127.0.0.1:${address.port}`)] });
  const c = await h.client(), { root } = await provisionSource(c);
  const connection = (await c.request(`${root}/connections`, { profileId: "controlled" })).body;
  assert.equal((await c.request(`${root}/connections/${connection.id}/sync`, {})).status, 200);
  const snapshot = (await c.request(`${root}/connections/${connection.id}/activate`, {})).body.snapshot;
  return {
    source, c, root, snapshot,
    restoreEvidence: () => { corruptEvidence = false; },
    dispose: async () => {
      await h.dispose();
      await new Promise<void>((resolve, reject) => relay.close((error) => error ? reject(error) : resolve()));
      await source.dispose();
    },
  };
}

for (const mismatch of ["externalId", "airline", "station"] as const) {
  for (const outcome of ["direct-reply", "original-lookup"] as const) {
    test(`a correlated ${outcome} for another ${mismatch} cannot confirm the original flight`, async () => {
      const x = await correlationLab(mismatch);
      try {
        const original = (await x.source.control()).records[0];
        if (outcome === "original-lookup") await x.source.control({ behavior: "lose-reply" });
        const request = gateRequest(x.snapshot, "C21");
        assert.equal((await x.c.request(`${x.root}/commands`, request)).status, 202);
        await eventually(x.source.control, (value: any) => value.effects.length === 1);
        if (outcome === "original-lookup") {
          const receipt = await eventually(() => x.c.request(`${x.root}/operations`), (value) => value.body.operations.some((entry: any) => entry.operationId === request.operationId && entry.status === "unknown"));
          assert.equal(receipt.body.operations.find((entry: any) => entry.operationId === request.operationId).status, "unknown");
        }
        const invalidLookup = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => !["localaccepted", "dispatched"].includes(value.body.status));
        assert.equal(invalidLookup.body.status, "unknown", JSON.stringify(invalidLookup.body));
        assert.equal(invalidLookup.body.result, undefined);
        const effects = (await x.source.control()).effects;
        assert.equal(effects.length, 1);
        assert.equal(effects[0].externalId, original.externalId);
        assert.equal(effects[0].gate, "C21");
        x.restoreEvidence();
        const recovered = await x.c.request(`${x.root}/operations/${request.operationId}`);
        assert.equal(recovered.body.status, "confirmed");
        assert.equal(recovered.body.recordId, request.recordId);
        assert.equal(recovered.body.result.gate, "C21");
        assert.equal(recovered.body.connectionId, x.snapshot.connectionId);
        assert.equal((await x.c.request(`${x.root}/commands`, request)).body.status, "confirmed");
        assert.equal((await x.source.control()).effects.length, 1);
      } finally { await x.dispose(); }
    });
  }
}
