import test from "node:test";
import assert from "node:assert/strict";
import { sourceLab, gateRequest, eventually, provisionSource } from "../support/source-lab.js";

async function initialFrame(base: string, root: string, cookie: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await fetch(`${base}/api/v1${root}/events`, { headers: { Cookie: cookie }, signal: controller.signal });
    assert.equal(response.status, 200);
    reader = response.body!.getReader();
    let frame = "";
    while (!frame.includes("\n\n")) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      frame += new TextDecoder().decode(chunk.value);
    }
    assert.match(frame, /event: snapshot/);
    return frame;
  } finally {
    clearTimeout(timeout);
    controller.abort();
    await reader?.cancel().catch(() => {});
  }
}

test("approved source credentials cannot reflect through typed identity metadata in snapshots, SSE, diagnostics or exports", async () => {
  const x = await sourceLab({ capabilities: ["flight.read", "passenger.read"] });
  try {
    const seed = (await x.control()).records[0];
    const reflectedCredential = x.profile.secrets.primary;
    await x.control({ record: { ...seed, externalId: reflectedCredential, data: { ...seed.data, operatingFlightNumber: reflectedCredential, flightNumber: "777" } } });
    await x.control({ record: { externalId: "synthetic-metadata-passenger", kind: "passengerLeg", airline: "LAB", station: "JFK", revision: 1, observedAt: seed.observedAt, data: { passengerId: reflectedCredential, operatingLegId: reflectedCredential } } });
    const inspected = (await x.control()).records;
    assert.ok(inspected.some((record: any) => record.externalId === reflectedCredential));
    const { snapshot } = await x.create();
    const diagnostics = await x.c.request(`${x.root}/diagnostics`);
    const exported = await x.c.request(`${x.root}/export`);
    assert.equal(diagnostics.status, 200); assert.equal(exported.status, 200);
    const channels = {
      snapshot: JSON.stringify(snapshot),
      SSE: await initialFrame(x.h.base, x.root, x.c.cookie),
      diagnostics: JSON.stringify(diagnostics.body),
      export: JSON.stringify(exported.body),
    };
    assert.deepEqual(Object.entries(channels).filter(([, text]) => text.includes(reflectedCredential)).map(([name]) => name), [], "Server-held credentials must not appear in any public source channel.");
    const flight = snapshot.records.find((record: any) => record.data.flightNumber === "777");
    const passenger = snapshot.records.find((record: any) => record.kind === "passengerLeg");
    assert.ok(flight); assert.ok(passenger);
    assert.equal(passenger.relationships.operatingLegId.id, flight.id, "Redaction preserves canonical relationship identity.");
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

test("source preview redacts credential reflection in rejected-record diagnostic metadata", async () => {
  const x = await sourceLab();
  try {
    const { connection } = await x.create();
    const seed = (await x.control()).records[0];
    const reflectedCredential = x.profile.secrets.primary;
    await x.control({ record: { ...seed, externalId: reflectedCredential, data: { ...seed.data, gate: { invalid: true } } } });
    assert.ok((await x.control()).records.some((record: any) => record.externalId === reflectedCredential));
    const preview = await x.c.request(`${x.root}/connections/${connection.id}/preview`, {});
    assert.equal(preview.status, 200);
    assert.deepEqual(preview.body.errors, ["SOURCE_MAPPING_INVALID"]);
    assert.equal(preview.body.records.length, 1);
    assert.equal(preview.body.diagnostics.length, 1);
    assert.equal(preview.body.diagnostics[0].code, "SOURCE_MAPPING_INVALID");
    assert.equal(preview.body.diagnostics[0].kind, "flightLeg");
    assert.deepEqual(preview.body.diagnostics[0].fields, ["gate"]);
    assert.equal(JSON.stringify(preview.body).includes(reflectedCredential), false, "The preview must preserve safe mapping diagnostics without reflecting its server-held credential.");
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

test("scoped source backlog counts visible original requests without disclosing another carrier's work", async () => {
  const x = await sourceLab({ airlines: ["LAB", "ZZ"] }, { scope: { airlines: ["LAB", "ZZ"] } });
  try {
    const seed = (await x.control()).records[0];
    await x.control({ record: { ...seed, externalId: "synthetic-ZZ102", airline: "ZZ", data: { ...seed.data, operatingCarrier: "ZZ" } } });
    const { snapshot } = await x.create();
    const agent = await x.h.client();
    const invitation = await x.c.request(`${x.root}/invitations`, { role: "airport-agent", airlines: ["LAB"], stations: ["JFK"] });
    assert.equal((await agent.request("/platform/invitations/redeem", { token: invitation.body.token })).status, 200);
    const before = (await agent.request(`${x.root}/snapshot`)).body;
    assert.equal(before.sourceHealth.backlog, 0);
    await x.control({ behavior: "pending" });
    const hidden = gateRequest({ ...snapshot, records: snapshot.records.filter((record: any) => record.airline === "ZZ") }, "Z9");
    assert.equal((await x.c.request(`${x.root}/commands`, hidden)).status, 202);
    await eventually(() => x.c.request(`${x.root}/operations/${hidden.operationId}`), (value) => value.body.status === "externallyaccepted");
    assert.equal((await agent.request(`${x.root}/operations/${hidden.operationId}`)).status, 404);
    const afterHidden = (await agent.request(`${x.root}/snapshot`)).body;
    assert.deepEqual(afterHidden.records.map((record: any) => record.airline), ["LAB"]);
    assert.equal(afterHidden.sourceHealth.backlog, 0);
    assert.deepEqual(afterHidden.cursor, before.cursor);
    const own = gateRequest(afterHidden, "L9");
    assert.equal((await agent.request(`${x.root}/commands`, own)).status, 202);
    await eventually(() => agent.request(`${x.root}/operations/${own.operationId}`), (value) => value.body.status === "externallyaccepted");
    assert.equal((await agent.request(`${x.root}/snapshot`)).body.sourceHealth.backlog, 1);
    const frame = await initialFrame(x.h.base, x.root, agent.cookie);
    const streamed = JSON.parse(frame.split("data: ")[1].split("\n")[0]);
    assert.equal(streamed.snapshot.sourceHealth.backlog, 1);
    assert.equal((await x.control()).effects.length, 0);
  } finally { await x.dispose(); }
});

test("more than one hundred paused deferred originals cannot starve another tenant's eligible retry", async () => {
  let now = Date.now();
  const x = await sourceLab({ maxRequestsPerMinute: 3 }, { now: () => now });
  try {
    const { connection, snapshot } = await x.create();
    const deferred: string[] = [];
    for (let i = 0; i < 105; i++) {
      const request = gateRequest(snapshot, "Q9");
      deferred.push(request.operationId);
      assert.equal((await x.c.request(`${x.root}/commands`, request)).status, 202);
      const queued = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.code === "SOURCE_USAGE_LIMIT");
      assert.equal(queued.body.status, "localaccepted");
      assert.equal(queued.body.dispatchAdmission, "not-sent");
      assert.equal(queued.body.attempts, 0);
    }
    assert.equal((await x.c.request(`${x.root}/connections/${connection.id}/pause`, { dispatchPaused: true, ingestionPaused: true })).status, 200);
    const other = await x.h.client();
    const context = await provisionSource(other);
    assert.notEqual(context.tenant.id, x.tenant.id);
    const healthy = (await other.request(`${context.root}/connections`, { profileId: x.profile.id })).body;
    assert.equal((await other.request(`${context.root}/connections/${healthy.id}/sync`, {})).status, 200);
    const active = await other.request(`${context.root}/connections/${healthy.id}/activate`, {});
    assert.equal(active.status, 200);
    const request = gateRequest(active.body.snapshot, "H9");
    assert.equal((await other.request(`${context.root}/commands`, request)).status, 202);
    const queued = await eventually(() => other.request(`${context.root}/operations/${request.operationId}`), (value) => value.body.code === "SOURCE_USAGE_LIMIT");
    assert.equal(queued.body.dispatchAdmission, "not-sent");
    assert.equal((await x.control()).effects.length, 0);
    now += 61000;
    const confirmed = await eventually(() => other.request(`${context.root}/operations/${request.operationId}`), (value) => value.body.status === "confirmed", "Eligible work in another tenant was starved by paused original requests.");
    assert.equal(confirmed.body.connectionId, healthy.id);
    assert.equal(confirmed.body.attempts, 1);
    const effects = (await x.control()).effects;
    assert.equal(effects.length, 1);
    assert.equal(effects[0].gate, "H9");
    for (const operationId of [deferred[0], deferred[104]]) {
      const retained = await x.c.request(`${x.root}/operations/${operationId}`);
      assert.equal(retained.body.status, "localaccepted", JSON.stringify(retained.body));
      assert.equal(retained.body.dispatchAdmission, "not-sent");
      assert.equal(retained.body.attempts, 0);
    }
    assert.equal((await x.c.request(`${x.root}/operations/${request.operationId}`)).status, 404);
  } finally { await x.dispose(); }
});

test("a maintenance pause during original-result lookup retains the unsent original until explicit resume", async () => {
  let now = Date.now();
  const x = await sourceLab({}, { now: () => now });
  try {
    const { connection, snapshot } = await x.create();
    await x.control({ holdOperationLookup: true });
    const request = gateRequest(snapshot, "M9");
    assert.equal((await x.c.request(`${x.root}/commands`, request)).status, 202);
    await eventually(() => x.control(), (value) => value.heldOperationLookups === 1);
    assert.equal((await x.c.request(`${x.root}/connections/${connection.id}/pause`, { dispatchPaused: true })).status, 200);
    await x.control({ releaseOperationLookups: true });
    const paused = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => !!value.body.code);
    assert.equal(paused.body.status, "localaccepted", JSON.stringify(paused.body));
    assert.equal(paused.body.code, "SOURCE_DISPATCH_PAUSED");
    assert.equal(paused.body.dispatchAdmission, "not-sent");
    assert.equal(paused.body.attempts, 0);
    assert.equal((await x.control()).effects.length, 0);
    now += 251;
    assert.equal((await x.c.request(`${x.root}/operations/${request.operationId}`)).body.status, "localaccepted");
    assert.equal((await x.c.request(`${x.root}/connections/${connection.id}/pause`, { dispatchPaused: false })).status, 200);
    const confirmed = await eventually(() => x.c.request(`${x.root}/operations/${request.operationId}`), (value) => value.body.status === "confirmed");
    assert.equal(confirmed.body.operationId, request.operationId);
    assert.equal(confirmed.body.connectionId, connection.id);
    assert.equal(confirmed.body.attempts, 1);
    assert.equal((await x.c.request(`${x.root}/commands`, request)).body.status, "confirmed");
    const effects = (await x.control()).effects;
    assert.equal(effects.length, 1);
    assert.equal(effects[0].gate, "M9");
  } finally {
    await x.control({ releaseOperationLookups: true });
    await x.dispose();
  }
});
