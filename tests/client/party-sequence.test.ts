import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { commandEnvelopeSchema, receiptSchema, type Receipt } from "@airline/contracts";
import {
  checkInParty, createOperationalTransport, operationEnvelope, OperationalContext,
  reconcilePartyReceipt, type Envelope, type PartyResult,
} from "@airline/operational-client";

test("party check-in preserves each original target and stops at a lost second reply until that exact operation is recovered", async t => {
  const submitted: Envelope[] = [], receipts = new Map<string, Receipt>();
  const reached = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const server = createServer(async (request, response) => {
    if (request.method === "GET") {
      const id = request.url!.split("/").at(-1)!;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(receipts.get(id)));
      return;
    }
    let raw = "";
    for await (const part of request) raw += part;
    const envelope = commandEnvelopeSchema.parse(JSON.parse(raw));
    submitted.push(envelope);
    const receipt: Receipt = {
      schemaVersion: 1, runId: "run-one", operationId: envelope.operationId, command: "checkIn",
      outcome: { status: "committed", code: "COMPLETED", message: "Traveller accepted." },
      simulationTime: "2026-10-04T17:15:00Z", wallTime: "2026-10-04T17:15:00Z",
      committedCursor: { runId: "run-one", sequence: submitted.length }, changes: { updates: [], tombstones: [] },
    };
    receipts.set(envelope.operationId, receipt);
    if (submitted.length === 1) { reached.resolve(); await release.promise; }
    if (submitted.length === 2) { response.destroy(); return; }
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(receipt));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    release.resolve();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The public party fixture did not open.");
  const transport = createOperationalTransport({ realm: "demo", origin: `http://127.0.0.1:${address.port}`, csrfToken: () => "synthetic-csrf" });
  const context = new OperationalContext({
    realm: "demo", actorId: "synthetic-actor", credentialReference: "synthetic-credential",
    tenantId: "tenant-one", workspaceId: "workspace-one", runId: "run-one", installationId: null,
    sourceGeneration: null, visibilityVersion: 1, moduleId: "passenger-desk",
  });
  const targets = [
    { passengerLegId: "leg-one", name: "Synthetic one", revision: 7 },
    { passengerLegId: "leg-two", name: "Synthetic two", revision: 4 },
    { passengerLegId: "leg-three", name: "Synthetic three", revision: 8 },
  ];
  let rows: PartyResult[] = [], selected = ["leg-one", "leg-two", "leg-three"];
  const original: { pending: Envelope | null } = { pending: null };
  const pending = checkInParty(targets, {
    initialize: initial => { rows = initial; },
    update: (id, patch) => { rows = rows.map(row => row.passengerLegId === id ? { ...row, ...patch } : row); },
    committed: id => { selected = selected.filter(value => value !== id); },
    command: async (name, payload, expected, feedback) => {
      const envelope = operationEnvelope(name, "desk-one", payload, expected);
      original.pending = envelope;
      feedback.started?.(envelope);
      try {
        const receipt = await transport.request({
          method: "POST", path: "/runs/run-one/commands", body: envelope,
          naming: { associationId: "association-one", captureReference: "capture-one" },
          context: context.capture(), decode: input => receiptSchema.parse(input), allowOutcome: true,
        });
        original.pending = null;
        return receipt;
      } catch {
        feedback.unconfirmed?.();
        return null;
      }
    },
  });
  await reached.promise;
  targets[1]!.passengerLegId = "replacement-leg";
  targets[1]!.revision = 99;
  assert.equal(submitted.length, 1);
  release.resolve();
  await pending;
  assert.deepEqual(submitted.map(envelope => ({ command: envelope.command, workstationId: envelope.workstationId, payload: envelope.payload, expected: envelope.expected })), [
    { command: "checkIn", workstationId: "desk-one", payload: { passengerLegId: "leg-one" }, expected: { passengerLegRevision: 7 } },
    { command: "checkIn", workstationId: "desk-one", payload: { passengerLegId: "leg-two" }, expected: { passengerLegRevision: 4 } },
  ]);
  assert.deepEqual(rows.map(row => [row.passengerLegId, row.status]), [["leg-one", "Completed"], ["leg-two", "Unconfirmed"], ["leg-three", "Not attempted"]]);
  assert.deepEqual(selected, ["leg-two", "leg-three"]);
  assert.ok(original.pending);
  assert.equal(original.pending.operationId, submitted[1]!.operationId);
  assert.equal(rows[1]!.operationId, original.pending.operationId);
  const receipt = await transport.request({ method: "GET", path: `/runs/run-one/operations/${original.pending.operationId}`, context: context.capture(), decode: input => receiptSchema.parse(input) });
  rows = reconcilePartyReceipt(rows, receipt);
  assert.deepEqual(rows.map(row => row.status), ["Completed", "Completed", "Not attempted"]);
  assert.equal(receipt.operationId, original.pending.operationId);
  assert.equal(submitted.length, 2);
});
