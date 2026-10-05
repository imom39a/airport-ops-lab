import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import { harness, LabClient } from "./helpers.js";
import { sourceProvider, sourceProfile, provisionSource, gateRequest, eventually } from "../support/source-lab.js";

for (const mismatch of ["operationId", "externalId", "airline", "station"] as const) {
  test(`restored unsent work requires original negative lookup evidence for ${mismatch} before retry`, async () => {
    const source = await sourceProvider();
    const original = (await source.control()).records[0];
    let corruptEvidence = false;
    const negativeLookups: string[] = [];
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
        if (req.url?.startsWith("/operations/") && payload.status === "not-found") {
          negativeLookups.push(decodeURIComponent(req.url.slice("/operations/".length)));
          if (corruptEvidence) {
            if (mismatch === "operationId") payload.operationId = "OTHER-ORIGINAL-REQUEST";
            else {
              payload.record = structuredClone(original);
              if (mismatch === "externalId") payload.record.externalId = "OTHER-OPERATING-LEG";
              if (mismatch === "airline") {
                payload.record.airline = "ZZ";
                payload.record.data.operatingCarrier = "ZZ";
              }
              if (mismatch === "station") {
                payload.record.station = "LAX";
                payload.record.data.departureStation = "LAX";
              }
            }
          }
        }
        res.writeHead(response.status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(payload));
      } catch {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "independent-relay-lost-reply" }));
      }
    });
    relay.listen(0, "127.0.0.1"); await once(relay, "listening");
    const address = relay.address(); assert.ok(address && typeof address !== "string");
    let now = Date.now();
    const profile = sourceProfile(`http://127.0.0.1:${address.port}`, { maxRequestsPerMinute: 6 });
    const first = await harness({ integrationProfiles: [profile], now: () => now });
    let restarted: Awaited<ReturnType<typeof harness>> | undefined;
    let closed = false;
    try {
      const c = await first.client(), { root } = await provisionSource(c);
      const connection = (await c.request(`${root}/connections`, { profileId: profile.id })).body;
      assert.equal((await c.request(`${root}/connections/${connection.id}/sync`, {})).status, 200);
      const snapshot = (await c.request(`${root}/connections/${connection.id}/activate`, {})).body.snapshot;
      // Snapshot+changes use two requests. Four read-only health checks exhaust
      // this window before lookup or command I/O can begin.
      for (let n = 0; n < 4; n++) assert.equal((await c.request(`${root}/connections/${connection.id}/test`, {})).status, 200);
      const request = gateRequest(snapshot, "RECOVER24");
      assert.equal((await c.request(`${root}/commands`, request)).status, 202);
      const queued = await eventually(() => c.request(`${root}/operations/${request.operationId}`), (value) => value.body.code === "SOURCE_USAGE_LIMIT");
      assert.equal(queued.body.status, "localaccepted");
      assert.equal(queued.body.dispatchAdmission, "not-sent");
      assert.equal(queued.body.attempts, 0);
      assert.equal((await source.control()).effects.length, 0);
      assert.equal(negativeLookups.length, 0);
      await first.close(); closed = true;
      now += 61000;
      corruptEvidence = true;
      restarted = await harness({ databasePath: first.databasePath, integrationProfiles: [profile], now: () => now });
      const recovered = await LabClient.create(restarted.base);
      recovered.cookie = c.cookie; recovered.csrf = c.csrf;
      const restored = (await recovered.request(`${root}/snapshot`)).body;
      assert.equal(restored.generation, snapshot.generation);
      assert.equal(restored.records[0].id, request.recordId);
      assert.equal(restored.connectionId, connection.id);
      assert.equal(restored.dispatchPaused, true);
      assert.equal((await recovered.request(`${root}/connections/${connection.id}/sync`, {})).status, 200);
      const fresh = (await recovered.request(`${root}/snapshot`)).body;
      assert.equal(fresh.sourceHealth.state, "healthy");
      assert.equal(fresh.sourceHealth.stale, false);
      assert.equal(fresh.dispatchPaused, true);
      const invalid = await recovered.request(`${root}/operations/${request.operationId}`);
      assert.equal(invalid.status, 202);
      assert.equal(invalid.body.status, "unknown", "Unrelated negative evidence must not authorize resubmission of the saved original.");
      assert.equal(invalid.body.operationId, request.operationId);
      assert.equal(invalid.body.recordId, request.recordId);
      assert.equal(invalid.body.connectionId, connection.id);
      assert.equal(invalid.body.dispatchAdmission, "not-sent");
      assert.equal(invalid.body.attempts, 0);
      assert.equal(invalid.body.result, undefined);
      assert.equal(negativeLookups.length, 1);
      const inspection = await source.control();
      assert.equal(inspection.effects.length, 0); assert.equal(inspection.operations.length, 0);
      const premature = await recovered.request(`${root}/connections/${connection.id}/pause`, { dispatchPaused: false });
      assert.equal(premature.status, 409, "The unresolved restored original must keep dispatch fenced.");
      assert.equal((await recovered.request(`${root}/snapshot`)).body.dispatchPaused, true);
      corruptEvidence = false;
      const reconciled = await recovered.request(`${root}/operations/${request.operationId}`);
      assert.equal(reconciled.body.status, "localaccepted");
      assert.equal(reconciled.body.code, "RECOVERED_NOT_SENT");
      assert.equal(reconciled.body.operationId, request.operationId);
      assert.equal((await source.control()).effects.length, 0);
      assert.equal((await recovered.request(`${root}/connections/${connection.id}/sync`, {})).status, 200);
      assert.equal((await recovered.request(`${root}/connections/${connection.id}/pause`, { dispatchPaused: false })).status, 200);
      const confirmed = await eventually(() => recovered.request(`${root}/operations/${request.operationId}`), (value) => value.body.status === "confirmed");
      assert.equal(confirmed.body.operationId, request.operationId);
      assert.equal(confirmed.body.recordId, request.recordId);
      assert.equal(confirmed.body.connectionId, connection.id);
      assert.equal(confirmed.body.attempts, 1);
      assert.equal(confirmed.body.result.gate, "RECOVER24");
      assert.equal(confirmed.body.result.recordId, request.recordId);
      assert.equal((await recovered.request(`${root}/commands`, request)).body.status, "confirmed");
      const effects = (await source.control()).effects;
      assert.equal(effects.length, 1);
      assert.equal(effects[0].operationId, negativeLookups[0]);
      assert.equal(effects[0].externalId, original.externalId);
      assert.equal(effects[0].gate, "RECOVER24");
      assert.equal(new Set(negativeLookups).size, 1, "Every lookup must use the same saved provider request key.");
    } finally {
      if (restarted) await restarted.dispose();
      if (!closed) await first.close();
      await rm(first.directory, { recursive: true, force: true });
      await new Promise<void>((resolve, reject) => relay.close((error) => error ? reject(error) : resolve()));
      await source.dispose();
    }
  });
}
