import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { once } from "node:events";
import { receiptSchema, type Receipt } from "@airline/contracts";
import { createOperationalTransport, OperationalContext, RequestError, type ClientContext } from "@airline/operational-client";

const scope: ClientContext = {
  realm: "named", actorId: "synthetic-employee", credentialReference: "credential-one",
  tenantId: "tenant-one", workspaceId: "workspace-one", runId: "run-old",
  installationId: null, sourceGeneration: null, visibilityVersion: 1, moduleId: "passenger-desk",
};
const recorded: Receipt = {
  schemaVersion: 1, runId: "run-old", operationId: "572f9496-d9e7-48dc-9b02-c2ed3c9f12e6",
  command: "assignSeat", outcome: { status: "committed", code: "COMPLETED", message: "Seat 21D assigned." },
  simulationTime: "2026-10-04T17:15:00Z", wallTime: "2026-10-04T17:15:00Z",
  committedCursor: { runId: "run-old", sequence: 19 }, changes: { updates: [], tombstones: [] },
};
type Received = { path: string; method: string; headers: IncomingHttpHeaders; body: unknown };
async function endpoint(reply: unknown, beforeReply?: () => Promise<void>, status = 200) {
  const received: Received[] = [];
  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const part of request) raw += part;
    received.push({ path: request.url!, method: request.method!, headers: request.headers, body: raw ? JSON.parse(raw) : null });
    await beforeReply?.();
    response.statusCode = status;
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(reply));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The public HTTP fixture did not open.");
  return {
    origin: `http://127.0.0.1:${address.port}`, received,
    close: () => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
  };
}

test("returned named command bytes cannot install after workspace replacement, while original transmitted intent stays exact", async t => {
  const server = await endpoint(recorded);
  t.after(server.close);
  const returned = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const context = new OperationalContext(scope);
  const transport = createOperationalTransport({
    realm: "named", origin: server.origin, csrfToken: () => "synthetic-product-csrf",
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      // The HTTP reply already arrived. Holding its returned bytes is distinct from aborting network I/O.
      const bytes = await response.text();
      returned.resolve();
      await release.promise;
      return new Response(bytes, { status: response.status, headers: response.headers });
    },
  });
  const envelope = {
    operationId: recorded.operationId, command: "assignSeat", workstationId: "desk-one",
    expected: { passengerLegRevision: 7, targetSeatRevision: 3 },
    payload: { passengerLegId: "leg-one", seat: "21D" },
  };
  const naming = { associationId: "association-one", captureReference: "capture-one" };
  const installed: Receipt[] = [];
  const pending = transport.request({
    method: "POST", path: "/runs/run-old/commands", body: envelope, naming,
    context: context.capture(), decode: input => receiptSchema.parse(input),
  }).then(receipt => { installed.push(receipt); return receipt; });
  await returned.promise;
  envelope.payload.seat = "99D";
  naming.captureReference = "capture-new";
  context.replace({ ...scope, workspaceId: "workspace-two" });
  assert.equal(server.received[0]!.path, "/api/v1/app/operations/runs/run-old/commands");
  assert.equal(server.received[0]!.method, "POST");
  assert.deepEqual(server.received[0]!.body, {
    operationId: "572f9496-d9e7-48dc-9b02-c2ed3c9f12e6", command: "assignSeat", workstationId: "desk-one",
    expected: { passengerLegRevision: 7, targetSeatRevision: 3 }, payload: { passengerLegId: "leg-one", seat: "21D" },
  });
  assert.equal(server.received[0]!.headers["x-client-association"], "association-one");
  assert.equal(server.received[0]!.headers["x-client-context"], "capture-one");
  assert.equal(server.received[0]!.headers["x-csrf-token"], "synthetic-product-csrf");
  const rejected = assert.rejects(pending, { name: "StaleContextError" });
  release.resolve();
  await rejected;
  assert.deepEqual(installed, []);
});

test("canceling an in-flight demo command does not install a result or classify the transmitted original as rejected", async t => {
  const reached = Promise.withResolvers<void>(), reply = Promise.withResolvers<void>();
  const server = await endpoint(recorded, async () => { reached.resolve(); await reply.promise; });
  t.after(async () => { reply.resolve(); await server.close(); });
  const context = new OperationalContext({ ...scope, realm: "demo" });
  const cancellation = new AbortController();
  const transport = createOperationalTransport({ realm: "demo", origin: server.origin, csrfToken: () => "synthetic-demo-csrf" });
  const installed: Receipt[] = [];
  const pending = transport.request({
    method: "POST", path: "/runs/run-old/commands", context: context.capture(), signal: cancellation.signal,
    body: { operationId: recorded.operationId, command: "assignSeat", workstationId: "desk-one", expected: { passengerLegRevision: 7 }, payload: { passengerLegId: "leg-one", seat: "21D" } },
    naming: { associationId: "association-one", captureReference: "capture-one" }, decode: input => receiptSchema.parse(input),
  }).then(receipt => { installed.push(receipt); return receipt; });
  await reached.promise;
  const rejected = assert.rejects(pending, error => {
    assert.ok(error instanceof Error);
    assert.equal(error.name, "AbortError");
    assert.equal("confirmed" in error, false);
    return true;
  });
  cancellation.abort();
  await rejected;
  assert.equal(server.received.length, 1);
  assert.equal(server.received[0]!.path, "/api/v1/runs/run-old/commands");
  assert.equal(server.received[0]!.headers["x-csrf-token"], "synthetic-demo-csrf");
  assert.equal(server.received[0]!.headers["x-client-context"], "capture-one");
  assert.deepEqual(installed, []);
  reply.resolve();
});

test("a refresh of the same admitted context retains the returned original receipt", async t => {
  const returned = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const server = await endpoint(recorded, async () => { returned.resolve(); await release.promise; });
  t.after(async () => { release.resolve(); await server.close(); });
  const context = new OperationalContext(scope);
  const lease = context.capture();
  const transport = createOperationalTransport({ realm: "named", origin: server.origin, csrfToken: () => "synthetic-product-csrf" });
  const installed: Receipt[] = [];
  const pending = transport.request({
    method: "GET", path: `/runs/run-old/operations/${recorded.operationId}`,
    context: lease, decode: input => receiptSchema.parse(input),
  }).then(receipt => { installed.push(receipt); return receipt; });
  await returned.promise;
  context.replace({ ...scope });
  assert.equal(lease.isCurrent(), true);
  assert.equal(lease.signal.aborted, false);
  release.resolve();
  const receipt = await pending;
  assert.deepEqual(installed, [recorded]);
  assert.equal(receipt.operationId, recorded.operationId);
  assert.equal(receipt.committedCursor?.sequence, 19);
  assert.equal(server.received[0]!.path, `/api/v1/app/operations/runs/run-old/operations/${recorded.operationId}`);
});

test("a named rejection and mismatched demo context never dispatch through the other credential realm", async t => {
  const server = await endpoint({ message: "Named admission required." }, undefined, 401);
  t.after(server.close);
  const transport = createOperationalTransport({ realm: "named", origin: server.origin, csrfToken: () => "synthetic-product-csrf" });
  const context = new OperationalContext(scope);
  await assert.rejects(transport.request({
    method: "GET", path: "/runs/run-old/snapshot", context: context.capture(), decode: input => receiptSchema.parse(input),
  }), error => {
    assert.ok(error instanceof RequestError);
    assert.equal(error.status, 401);
    assert.equal(error.confirmed, true);
    assert.equal(error.message, "Named admission required.");
    return true;
  });
  await assert.rejects(transport.request({
    method: "GET", path: "/runs/run-old/snapshot",
    context: new OperationalContext({ ...scope, realm: "demo" }).capture(),
    decode: input => receiptSchema.parse(input),
  }), /different credential realm/);
  assert.deepEqual(server.received.map(request => request.path), ["/api/v1/app/operations/runs/run-old/snapshot"]);
  assert.equal(server.received[0]!.headers["x-csrf-token"], undefined);
});

test("a credential replacement during asynchronous response decoding cannot install the old receipt", async t => {
  const decoded = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const server = await endpoint(recorded);
  t.after(async () => { release.resolve(); await server.close(); });
  const context = new OperationalContext(scope);
  const transport = createOperationalTransport({ realm: "named", origin: server.origin, csrfToken: () => "synthetic-product-csrf" });
  const installed: unknown[] = [];
  const pending = transport.request({
    method: "GET", path: `/runs/run-old/operations/${recorded.operationId}`, context: context.capture(),
    decode: async input => {
      const receipt = receiptSchema.parse(input);
      decoded.resolve();
      await release.promise;
      return receipt;
    },
  }).then(receipt => { installed.push(receipt); return receipt; });
  await decoded.promise;
  context.replace({ ...scope, credentialReference: "credential-two" });
  const rejected = assert.rejects(pending, { name: "StaleContextError" });
  release.resolve();
  await rejected;
  assert.deepEqual(installed, []);
  assert.equal(server.received.length, 1);
});

test("named writes reject missing and demo CSRF tokens, then commit only with their own captured product token", async t => {
  const productToken = "synthetic-product-csrf";
  const received: Received[] = [];
  let effects = 0;
  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const part of request) raw += part;
    received.push({ path: request.url!, method: request.method!, headers: request.headers, body: JSON.parse(raw) });
    response.setHeader("Content-Type", "application/json");
    if (request.headers["x-csrf-token"] !== productToken) {
      response.statusCode = 403;
      response.end(JSON.stringify({ error: { code: "CSRF_REJECTED", message: "Use this product session's token." } }));
      return;
    }
    effects++;
    response.end(JSON.stringify(recorded));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The named mutation HTTP fixture did not open.");
  const origin = `http://127.0.0.1:${address.port}`;
  const envelope = {
    operationId: recorded.operationId, command: "assignSeat", workstationId: "desk-one",
    expected: { passengerLegRevision: 7, targetSeatRevision: 3 }, payload: { passengerLegId: "leg-one", seat: "21D" },
  };
  const missing = await fetch(`${origin}/api/v1/app/operations/runs/run-old/commands`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(envelope),
  });
  assert.equal(missing.status, 403);
  await missing.json();
  let selectedToken = "synthetic-demo-csrf";
  const options: { realm: "named"; origin: string; csrfToken: () => string } = { realm: "named", origin, csrfToken: () => selectedToken };
  const transport = createOperationalTransport(options);
  const context = new OperationalContext(scope);
  const installed: Receipt[] = [];
  const attempt = async () => {
    try {
      const receipt = await transport.request({
        method: "POST", path: "/runs/run-old/commands", body: envelope,
        naming: { associationId: "association-one", captureReference: "capture-one" },
        context: context.capture(), decode: input => receiptSchema.parse(input),
      });
      installed.push(receipt);
      return 200;
    } catch (error) {
      assert.ok(error instanceof RequestError);
      return error.status;
    }
  };
  const wrong = await attempt();
  selectedToken = productToken;
  const right = await attempt();
  assert.deepEqual([missing.status, wrong, right], [403, 403, 200]);
  assert.deepEqual(received.map(request => request.headers["x-csrf-token"]), [undefined, "synthetic-demo-csrf", productToken]);
  assert.deepEqual(received.map(request => request.path), Array(3).fill("/api/v1/app/operations/runs/run-old/commands"));
  assert.ok(received.every(request => request.method === "POST"));
  for (const request of received) assert.deepEqual(request.body, envelope);
  assert.equal(received[2]!.headers["x-client-association"], "association-one");
  assert.equal(received[2]!.headers["x-client-context"], "capture-one");
  assert.equal(effects, 1);
  assert.deepEqual(installed, [recorded]);
});
