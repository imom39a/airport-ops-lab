import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { once } from "node:events";
import { receiptSchema, type Receipt } from "@airline/contracts";
import { createOperationalTransport, createScannerClient, OperationalContext, StaleContextError, RequestError, type ClientContext } from "@airline/operational-client";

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

test("retiring scanner close keeps its transmitted identity and cannot install a late reply after credential replacement", async t => {
  const received = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const server = await endpoint({ status: "closed" }, async () => { received.resolve(); await release.promise; });
  t.after(() => { release.resolve(); return server.close(); });
  const context = new OperationalContext({ ...scope, moduleId: "gate" });
  const transport = createOperationalTransport({ realm: "named", origin: server.origin, csrfToken: () => "synthetic-product-csrf" });
  const installed: unknown[] = [], gateContextId = "fe7b5313-89c2-4e11-9cff-c1784a60884a";
  const pending = createScannerClient(transport).close(context.capture(), scope.runId!, { gateContextId }).then(reply => { installed.push(reply); return reply; });
  const rejection = assert.rejects(pending, StaleContextError);
  // A retiring owner ends immediately, before the TCP request reaches service.
  context.replace({ ...scope, credentialReference: "credential-two", realm: "demo" });
  await received.promise;
  assert.deepEqual(server.received.map(row => ({ path: row.path, method: row.method, body: row.body, csrf: row.headers["x-csrf-token"] })), [{ path: "/api/v1/app/operations/runs/run-old/scanner/close", method: "POST", body: { gateContextId }, csrf: "synthetic-product-csrf" }]);
  release.resolve(); await rejection;
  assert.deepEqual(installed, []);
  assert.throws(() => createScannerClient(transport).close(context.capture(), scope.runId!, { gateContextId }), /credential realm/);
  assert.equal(server.received.length, 1);
});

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

type RevocationWire = { path: string; method: string; headers: IncomingHttpHeaders; body: string };
type RevocationEffect = { realm: "named" | "demo"; subject: string };
async function revocationEndpoint(beforeReply?: () => Promise<void>) {
  const received: RevocationWire[] = [];
  const effects: RevocationEffect[] = [];
  const server = createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.method === "GET" && request.url === "/revocation-effects") {
      response.end(JSON.stringify(effects));
      return;
    }
    let raw = "";
    for await (const part of request) raw += part;
    received.push({ path: request.url!, method: request.method!, headers: request.headers, body: raw });
    const named = request.url === "/api/v1/app/operations/platform/workspaces/workspace-one/grants/synthetic-target";
    const demo = request.url === "/api/v1/platform/workspaces/workspace-one/grants/synthetic-target";
    if (request.method !== "DELETE" || (!named && !demo)) {
      response.statusCode = 404;
      response.end(JSON.stringify({ message: "This revocation route does not exist." }));
      return;
    }
    const requiredToken = named ? "synthetic-product-csrf" : "synthetic-demo-csrf";
    if (request.headers["x-csrf-token"] !== requiredToken) {
      response.statusCode = 403;
      response.end(JSON.stringify({ message: "Use the selected credential realm's token." }));
      return;
    }
    if (raw !== "") {
      response.statusCode = 400;
      response.end(JSON.stringify({ message: "Revocation does not accept a body." }));
      return;
    }
    effects.push({ realm: named ? "named" : "demo", subject: "synthetic-target" });
    await beforeReply?.();
    response.end(JSON.stringify({ status: "revoked" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The revocation HTTP fixture did not open.");
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    origin, received,
    effects: async (): Promise<RevocationEffect[]> => {
      const response = await fetch(`${origin}/revocation-effects`);
      assert.equal(response.status, 200);
      return response.json();
    },
    close: () => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
  };
}
const administrationScope: ClientContext = { ...scope, runId: null, moduleId: "workspace-admin" };
const grantRevocationPath = "/platform/workspaces/workspace-one/grants/synthetic-target";
function decodeRevocation(input: unknown) {
  assert.deepEqual(input, { status: "revoked" });
  return { status: "revoked" };
}

test("DELETE revocation rejects missing and other-realm tokens, then transmits captured own-realm tokens and naming without a body", async t => {
  const server = await revocationEndpoint();
  t.after(server.close);
  const missing = await fetch(`${server.origin}/api/v1/app/operations/platform/workspaces/workspace-one/grants/synthetic-target`, { method: "DELETE" });
  assert.equal(missing.status, 403);
  await missing.json();
  const missingDemo = await fetch(`${server.origin}/api/v1/platform/workspaces/workspace-one/grants/synthetic-target`, { method: "DELETE" });
  assert.equal(missingDemo.status, 403);
  await missingDemo.json();
  assert.deepEqual(await server.effects(), []);

  for (const realm of ["named", "demo"] as const) {
    const ownToken = realm === "named" ? "synthetic-product-csrf" : "synthetic-demo-csrf";
    let selectedToken = realm === "named" ? "synthetic-demo-csrf" : "synthetic-product-csrf";
    const context = new OperationalContext({ ...administrationScope, realm });
    const naming = { associationId: "association-one", captureReference: "capture-one" };
    const ready = Promise.withResolvers<void>(), send = Promise.withResolvers<void>();
    t.after(() => send.resolve());
    let hold = false;
    const transport = createOperationalTransport({
      realm, origin: server.origin, csrfToken: () => selectedToken,
      fetch: async (input, init) => {
        if (hold) { ready.resolve(); await send.promise; }
        return fetch(input, init);
      },
    });
    await assert.rejects(transport.request({
      method: "DELETE", path: grantRevocationPath, naming,
      context: context.capture(), decode: decodeRevocation,
    }), error => {
      assert.ok(error instanceof RequestError);
      assert.equal(error.status, 403);
      assert.equal(error.confirmed, true);
      return true;
    });
    assert.deepEqual(await server.effects(), realm === "named" ? [] : [{ realm: "named", subject: "synthetic-target" }]);
    selectedToken = ownToken;
    hold = true;
    const pending = transport.request({
      method: "DELETE", path: grantRevocationPath, naming,
      context: context.capture(), decode: decodeRevocation,
    });
    await ready.promise;
    selectedToken = "token-after-submission";
    naming.associationId = "association-after-submission";
    naming.captureReference = "capture-after-submission";
    send.resolve();
    assert.deepEqual(await pending, { status: "revoked" });
  }

  assert.deepEqual(server.received.map(request => request.path), [
    "/api/v1/app/operations/platform/workspaces/workspace-one/grants/synthetic-target",
    "/api/v1/platform/workspaces/workspace-one/grants/synthetic-target",
    "/api/v1/app/operations/platform/workspaces/workspace-one/grants/synthetic-target",
    "/api/v1/app/operations/platform/workspaces/workspace-one/grants/synthetic-target",
    "/api/v1/platform/workspaces/workspace-one/grants/synthetic-target",
    "/api/v1/platform/workspaces/workspace-one/grants/synthetic-target",
  ]);
  assert.deepEqual(server.received.map(request => request.headers["x-csrf-token"]), [
    undefined, undefined, "synthetic-demo-csrf", "synthetic-product-csrf", "synthetic-product-csrf", "synthetic-demo-csrf",
  ]);
  for (const request of server.received) {
    assert.equal(request.method, "DELETE");
    assert.equal(request.body, "");
  }
  for (const request of server.received.slice(2)) {
    assert.equal(request.headers["x-client-association"], "association-one");
    assert.equal(request.headers["x-client-context"], "capture-one");
  }
  assert.deepEqual(await server.effects(), [
    { realm: "named", subject: "synthetic-target" },
    { realm: "demo", subject: "synthetic-target" },
  ]);
});

test("returned DELETE bytes cannot install after context replacement, while the transmitted revocation stays exact", async t => {
  const server = await revocationEndpoint();
  const returned = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  t.after(async () => { release.resolve(); await server.close(); });
  const context = new OperationalContext(administrationScope);
  const naming = { associationId: "association-one", captureReference: "capture-one" };
  let selectedToken = "synthetic-product-csrf";
  const transport = createOperationalTransport({
    realm: "named", origin: server.origin, csrfToken: () => selectedToken,
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      const bytes = await response.text();
      returned.resolve();
      await release.promise;
      return new Response(bytes, { status: response.status, headers: response.headers });
    },
  });
  const installed: unknown[] = [];
  const pending = transport.request({
    method: "DELETE", path: grantRevocationPath, naming,
    context: context.capture(), decode: decodeRevocation,
  }).then(result => { installed.push(result); return result; });
  await returned.promise;
  selectedToken = "token-after-submission";
  naming.captureReference = "capture-after-submission";
  context.replace({ ...administrationScope, workspaceId: "workspace-two" });
  const rejected = assert.rejects(pending, { name: "StaleContextError" });
  release.resolve();
  await rejected;
  assert.deepEqual(installed, []);
  assert.equal(server.received.length, 1);
  assert.equal(server.received[0]!.path, "/api/v1/app/operations/platform/workspaces/workspace-one/grants/synthetic-target");
  assert.equal(server.received[0]!.method, "DELETE");
  assert.equal(server.received[0]!.body, "");
  assert.equal(server.received[0]!.headers["x-csrf-token"], "synthetic-product-csrf");
  assert.equal(server.received[0]!.headers["x-client-association"], "association-one");
  assert.equal(server.received[0]!.headers["x-client-context"], "capture-one");
  assert.deepEqual(await server.effects(), [{ realm: "named", subject: "synthetic-target" }]);
});

test("credential replacement during DELETE decoding cannot install the old revocation response", async t => {
  const server = await revocationEndpoint();
  const decoded = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  t.after(async () => { release.resolve(); await server.close(); });
  const context = new OperationalContext(administrationScope);
  const transport = createOperationalTransport({ realm: "named", origin: server.origin, csrfToken: () => "synthetic-product-csrf" });
  const installed: unknown[] = [];
  const pending = transport.request({
    method: "DELETE", path: grantRevocationPath, naming: null, context: context.capture(),
    decode: async input => {
      const result = decodeRevocation(input);
      decoded.resolve();
      await release.promise;
      return result;
    },
  }).then(result => { installed.push(result); return result; });
  await decoded.promise;
  context.replace({ ...administrationScope, credentialReference: "credential-two" });
  const rejected = assert.rejects(pending, { name: "StaleContextError" });
  release.resolve();
  await rejected;
  assert.deepEqual(installed, []);
  assert.equal(server.received.length, 1);
  assert.equal(server.received[0]!.headers["x-client-association"], undefined);
  assert.equal(server.received[0]!.headers["x-client-context"], undefined);
  assert.deepEqual(await server.effects(), [{ realm: "named", subject: "synthetic-target" }]);
});

test("canceling a sent DELETE preserves uncertainty, and a mismatched realm cannot dispatch another revocation", async t => {
  const reached = Promise.withResolvers<void>(), reply = Promise.withResolvers<void>();
  const server = await revocationEndpoint(async () => { reached.resolve(); await reply.promise; });
  t.after(async () => { reply.resolve(); await server.close(); });
  const context = new OperationalContext({ ...administrationScope, realm: "demo" });
  const cancellation = new AbortController();
  const transport = createOperationalTransport({ realm: "demo", origin: server.origin, csrfToken: () => "synthetic-demo-csrf" });
  const installed: unknown[] = [];
  const pending = transport.request({
    method: "DELETE", path: grantRevocationPath, naming: null,
    context: context.capture(), signal: cancellation.signal, decode: decodeRevocation,
  }).then(result => { installed.push(result); return result; });
  await reached.promise;
  const rejected = assert.rejects(pending, error => {
    assert.ok(error instanceof Error);
    assert.equal(error.name, "AbortError");
    assert.equal("confirmed" in error, false);
    return true;
  });
  cancellation.abort();
  await rejected;
  await assert.rejects(transport.request({
    method: "DELETE", path: grantRevocationPath, naming: null,
    context: new OperationalContext(administrationScope).capture(), decode: decodeRevocation,
  }), /different credential realm/);
  assert.deepEqual(installed, []);
  assert.equal(server.received.length, 1);
  assert.equal(server.received[0]!.path, "/api/v1/platform/workspaces/workspace-one/grants/synthetic-target");
  assert.equal(server.received[0]!.method, "DELETE");
  assert.equal(server.received[0]!.body, "");
  assert.equal(server.received[0]!.headers["x-csrf-token"], "synthetic-demo-csrf");
  assert.deepEqual(await server.effects(), [{ realm: "demo", subject: "synthetic-target" }]);
  reply.resolve();
});
