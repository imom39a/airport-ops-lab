import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "./helpers.js";

test("only an approved profile can configure a connected workspace", async () => {
  const h = await harness();
  try {
    const c = await h.client();
    await c.staff();
    const tenant = await c.request("/platform/tenants", {
      name: "Adapter airline",
    });
    assert.equal(tenant.status, 201);
    const workspace = await c.request(
      `/platform/tenants/${tenant.body.id}/workspaces`,
      {
        name: "Connected desk",
        mode: "connected",
        airlines: ["LAB"],
        stations: ["JFK"],
      },
    );
    assert.equal(workspace.status, 201);
    const result = await c.request(
      `/platform/workspaces/${workspace.body.id}/connections`,
      { profileId: "not-approved", baseUrl: "http://127.0.0.1:9" },
    );
    assert.equal(result.status, 422);
    assert.equal(result.body.error.code, "PROFILE_NOT_APPROVED");
  } finally {
    await h.dispose();
  }
});

import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createControlledProvider } from "../../apps/controlled-provider/src/provider.js";
async function connected(
  options: {
    stations?: string[];
    pollIntervalMs?: number;
    capabilities?: string[];
    narrowProfile?: boolean;
    now?: () => number;
    healthReplyBarrier?: boolean;
  } = {},
) {
  const directory = await mkdtemp(join(tmpdir(), "independent-source-"));
  const provider = await createControlledProvider({
    databasePath: join(directory, "provider.sqlite"),
    token: "provider-server-secret",
    controlToken: "provider-control-secret",
  });
  provider.server.listen(0, "127.0.0.1");
  await once(provider.server, "listening");
  const address = provider.server.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}`;
  const heldHealth: {
    res: import("node:http").ServerResponse;
    text: string;
    status: number;
  }[] = [];
  let proxy: import("node:http").Server | undefined;
  let approvedBase = base;
  if (options.healthReplyBarrier) {
    proxy = createServer(async (req, res) => {
      if (req.url === "/held-health" || req.url === "/release-health") {
        if (req.headers.authorization !== "Bearer provider-control-secret") {
          res.writeHead(401);
          res.end();
          return;
        }
        if (req.url === "/release-health")
          for (const held of heldHealth.splice(0)) {
            held.res.writeHead(held.status, {
              "Content-Type": "application/json",
            });
            held.res.end(held.text);
          }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ heldHealth: heldHealth.length }));
        return;
      }
      let body = "";
      for await (const chunk of req) body += chunk;
      const upstream = await fetch(base + req.url, {
        method: req.method,
        headers: {
          Authorization: req.headers.authorization ?? "",
          "Content-Type": "application/json",
        },
        body: body || undefined,
      });
      const text = await upstream.text();
      if (req.url === "/health") {
        heldHealth.push({ res, text, status: upstream.status });
        return;
      }
      res.writeHead(upstream.status, { "Content-Type": "application/json" });
      res.end(text);
    });
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    approvedBase = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`;
  }
  const profile = {
    id: "controlled",
    label: "Controlled HTTP provider",
    namespace: "controlled-account",
    tenantIds: ["*"],
    baseUrl: approvedBase,
    secretRef: "primary",
    secrets: {
      primary: "provider-server-secret",
      rotated: "provider-next-secret",
    },
    capabilities: options.capabilities ?? [
      "flight.read",
      "flight.setGate",
      "operation.lookup",
    ],
    airlines: ["LAB"],
    stations: options.stations ?? ["JFK"],
    pollIntervalMs: options.pollIntervalMs ?? 1000,
  };
  const h = await harness({
    now: options.now,
    integrationProfiles: options.narrowProfile
      ? [
          profile,
          {
            ...profile,
            id: "narrow",
            label: "JFK source scope",
            stations: ["JFK"],
          },
        ]
      : [profile],
  });
  const c = await h.client();
  await c.staff();
  const tenant = (
    await c.request("/platform/tenants", { name: "Controlled airline" })
  ).body;
  const workspace = (
    await c.request(`/platform/tenants/${tenant.id}/workspaces`, {
      name: "Connected desk",
      mode: "connected",
      airlines: ["LAB"],
      stations: profile.stations,
    })
  ).body;
  const root = `/platform/workspaces/${workspace.id}`;
  const actor = (await c.request("/session")).body.actorId;
  await c.request(`${root}/grants`, {
    actorId: actor,
    role: "facilitator",
    airlines: ["LAB"],
    stations: profile.stations,
  });
  const control = async (body?: unknown) => {
    const res = await fetch(base + (body ? "/control" : "/inspection"), {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: "Bearer provider-control-secret",
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return res.json();
  };
  return {
    h,
    c,
    root,
    workspace,
    tenant,
    profile,
    provider,
    directory,
    control,
    healthControl: async (action: "held-health" | "release-health") =>
      (
        await fetch(approvedBase + "/" + action, {
          headers: { Authorization: "Bearer provider-control-secret" },
        })
      ).json(),
    dispose: async () => {
      for (const held of heldHealth.splice(0)) {
        held.res.writeHead(held.status, { "Content-Type": "application/json" });
        held.res.end(held.text);
      }
      await h.dispose();
      if (proxy) {
        proxy.closeAllConnections();
        await new Promise<void>((resolve) => proxy!.close(() => resolve()));
      }
      await provider.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

test("preview does not ingest; complete snapshot hands off changes and confirms only a real provider effect", async () => {
  const x = await connected();
  try {
    const connection = await x.c.request(`${x.root}/connections`, {
      profileId: "controlled",
    });
    assert.equal(connection.status, 201);
    const id = connection.body.id;
    const preview = await x.c.request(
      `${x.root}/connections/${id}/preview`,
      {},
    );
    assert.equal(preview.body.records[0].data.gate, "A12");
    assert.equal((await x.c.request(`${x.root}/snapshot`)).body.ready, false);
    assert.equal(
      (await x.c.request(`${x.root}/connections/${id}/sync`, {})).status,
      200,
    );
    const activated = await x.c.request(
      `${x.root}/connections/${id}/activate`,
      {},
    );
    assert.equal(activated.status, 200);
    const snapshot = activated.body.snapshot;
    const flight = snapshot.records[0];
    const request = {
      operationId: randomUUID(),
      command: "setGate",
      recordId: flight.id,
      generation: snapshot.generation,
      expectedRevision: 1,
      payload: { gate: "B20" },
    };
    const accepted = await x.c.request(`${x.root}/commands`, request);
    assert.equal(accepted.status, 202);
    assert.equal(accepted.body.status, "localaccepted");
    let receipt = accepted.body;
    for (
      let n = 0;
      n < 60 && !["confirmed", "rejected", "unknown"].includes(receipt.status);
      n++
    ) {
      await new Promise((r) => setTimeout(r, 15));
      receipt = (
        await x.c.request(`${x.root}/operations/${request.operationId}`)
      ).body;
    }
    assert.equal(receipt.status, "confirmed");
    const inspection = await x.control();
    assert.deepEqual(
      inspection.effects.map((e: any) => e.gate),
      ["B20"],
    );
    assert.equal(
      (await x.c.request(`${x.root}/commands`, request)).body.status,
      "confirmed",
    );
    assert.equal((await x.control()).effects.length, 1);
    assert.equal(
      (
        await x.c.request(`${x.root}/commands`, {
          ...request,
          payload: { gate: "B21" },
        })
      ).status,
      409,
    );
    const serialized = JSON.stringify(
      (await x.c.request(`${x.root}/export`)).body,
    );
    assert.ok(!serialized.includes("provider-server-secret"));
    assert.ok(!serialized.includes("secretRef"));
  } finally {
    await x.dispose();
  }
});

test("overlapping workspaces share current facts in their trusted source namespace", async () => {
  const x = await connected();
  try {
    const second = (
      await x.c.request(`/platform/tenants/${x.tenant.id}/workspaces`, {
        name: "Second desk",
        mode: "connected",
        airlines: ["LAB"],
        stations: ["JFK"],
      })
    ).body;
    const roots = [x.root, `/platform/workspaces/${second.id}`];
    for (const root of roots) {
      const conn = (
        await x.c.request(`${root}/connections`, { profileId: "controlled" })
      ).body;
      await x.c.request(`${root}/connections/${conn.id}/sync`, {});
      await x.c.request(`${root}/connections/${conn.id}/activate`, {});
    }
    const a = (await x.c.request(`${roots[0]}/connections`)).body
      .connections[0];
    const before = (await x.c.request(`${roots[1]}/snapshot`)).body;
    const r = (await x.control()).records[0];
    r.revision = 2;
    r.data.gate = "C30";
    await x.control({ record: r });
    await x.c.request(`${roots[0]}/connections/${a.id}/sync`, {});
    const after = (await x.c.request(`${roots[1]}/snapshot`)).body;
    assert.equal(after.records[0].id, before.records[0].id);
    assert.equal(after.records[0].data.gate, "C30");
    assert.equal(after.records[0].provenance.sourceRevision, 2);
  } finally {
    await x.dispose();
  }
});

test("known provider acceptance stays pending and fences cutover until original evidence confirms it", async () => {
  const x = await connected();
  try {
    const a = (
      await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    let snap = (await x.c.request(`${x.root}/connections/${a.id}/activate`, {}))
      .body.snapshot;
    const b = (
      await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${x.root}/connections/${b.id}/sync`, {});
    await x.control({ behavior: "pending" });
    const id = randomUUID();
    await x.c.request(`${x.root}/commands`, {
      operationId: id,
      command: "setGate",
      recordId: snap.records[0].id,
      generation: snap.generation,
      expectedRevision: 1,
      payload: { gate: "D40" },
    });
    let receipt: any;
    for (let n = 0; n < 60; n++) {
      await new Promise((r) => setTimeout(r, 15));
      receipt = (await x.c.request(`${x.root}/operations/${id}`)).body;
      if (receipt.status !== "localaccepted" && receipt.status !== "dispatched")
        break;
    }
    assert.equal(receipt.status, "externallyaccepted");
    assert.equal((await x.control()).effects.length, 0);
    assert.equal(
      (await x.c.request(`${x.root}/connections/${b.id}/activate`, {})).body
        .error.code,
      "UNRESOLVED_OPERATIONS",
    );
    const inspection = await x.control();
    await x.control({
      resolveOperationId: inspection.operations[0].operationId,
    });
    assert.equal(
      (await x.c.request(`${x.root}/operations/${id}`)).body.status,
      "confirmed",
    );
    const activated = await x.c.request(
      `${x.root}/connections/${b.id}/activate`,
      {},
    );
    assert.equal(activated.status, 200);
    assert.equal(activated.body.snapshot.generation, 2);
    const stale = await x.c.request(`${x.root}/commands`, {
      operationId: randomUUID(),
      command: "setGate",
      recordId: snap.records[0].id,
      generation: 1,
      expectedRevision: 1,
      payload: { gate: "D41" },
    });
    assert.equal(stale.body.error.code, "STALE_GENERATION");
  } finally {
    await x.dispose();
  }
});

test("lost provider reply reconciles the original operation without a second effect", async () => {
  const x = await connected();
  try {
    const a = (
      await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    const snap = (
      await x.c.request(`${x.root}/connections/${a.id}/activate`, {})
    ).body.snapshot;
    await x.control({ behavior: "lose-reply" });
    const request = {
      operationId: randomUUID(),
      command: "setGate",
      recordId: snap.records[0].id,
      generation: snap.generation,
      expectedRevision: 1,
      payload: { gate: "E50" },
    };
    await x.c.request(`${x.root}/commands`, request);
    let inspection: any;
    for (let n = 0; n < 60; n++) {
      inspection = await x.control();
      if (inspection.effects.length) break;
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(inspection.effects[0].gate, "E50");
    await new Promise((r) => setTimeout(r, 20));
    const replay = await x.c.request(`${x.root}/commands`, request);
    assert.equal(replay.body.status, "unknown");
    assert.equal(
      (await x.c.request(`${x.root}/operations/${request.operationId}`)).body
        .status,
      "confirmed",
    );
    assert.equal((await x.control()).effects.length, 1);
  } finally {
    await x.dispose();
  }
});

test("incomplete bootstrap stays unready; gaps, reordering, withdrawal and source reset recover explicitly", async () => {
  const x = await connected();
  try {
    const a = (
      await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
    ).body;
    await x.control({ complete: false });
    assert.equal(
      (await x.c.request(`${x.root}/connections/${a.id}/sync`, {})).body.error
        .code,
      "SNAPSHOT_INCOMPLETE",
    );
    assert.equal(
      (await x.c.request(`${x.root}/connections/${a.id}/activate`, {})).status,
      409,
    );
    await x.control({ complete: true });
    await x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    await x.c.request(`${x.root}/connections/${a.id}/activate`, {});
    const r = (await x.control()).records[0];
    r.revision = 2;
    r.data.gate = "F60";
    await x.control({ record: r });
    r.revision = 3;
    r.data.gate = "F61";
    await x.control({ record: r, delivery: "reorder" });
    await x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    assert.equal(
      (await x.c.request(`${x.root}/snapshot`)).body.records[0].data.gate,
      "F61",
    );
    r.revision = 4;
    r.data.gate = "F62";
    await x.control({ record: r, delivery: "duplicate" });
    await x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    assert.equal(
      (await x.c.request(`${x.root}/snapshot`)).body.records.length,
      1,
    );
    r.revision = 5;
    r.data.gate = "F63";
    await x.control({ record: r, delivery: "gap" });
    assert.equal(
      (await x.c.request(`${x.root}/connections/${a.id}/sync`, {})).body.error
        .code,
      "SOURCE_GAP",
    );
    assert.equal((await x.c.request(`${x.root}/snapshot`)).body.ready, false);
    await x.control({ delivery: "normal" });
    await x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    assert.equal(
      (await x.c.request(`${x.root}/snapshot`)).body.records[0].data.gate,
      "F63",
    );
    r.revision = 6;
    r.deleted = true;
    await x.control({ record: r });
    await x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    assert.equal(
      (await x.c.request(`${x.root}/snapshot`)).body.records.length,
      0,
    );
    await x.control({ reset: true });
    r.revision = 1;
    delete r.deleted;
    r.data.gate = "R10";
    await x.control({ record: r });
    assert.equal(
      (await x.c.request(`${x.root}/connections/${a.id}/sync`, {})).body.error
        .code,
      "SOURCE_RESET",
    );
    await x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    assert.equal(
      (await x.c.request(`${x.root}/snapshot`)).body.records[0].data.gate,
      "R10",
    );
  } finally {
    await x.dispose();
  }
});

test("continuous provider changes reach authorized SSE without a manual sync", async () => {
  const x = await connected();
  let abort: AbortController | undefined;
  try {
    const a = (
      await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    await x.c.request(`${x.root}/connections/${a.id}/activate`, {});
    abort = new AbortController();
    const response = await fetch(x.h.base + `/api/v1${x.root}/events`, {
      headers: { Cookie: x.c.cookie },
      signal: abort.signal,
    });
    assert.equal(response.status, 200);
    const reader = response.body!.getReader();
    let text = "";
    const decoder = new TextDecoder();
    text += decoder.decode((await reader.read()).value);
    assert.ok(text.includes("event: snapshot"));
    const r = (await x.control()).records[0];
    r.revision = 2;
    r.data.gate = "S70";
    await x.control({ record: r });
    const deadline = Date.now() + 3500;
    while (!text.includes("S70") && Date.now() < deadline) {
      const chunk = await Promise.race([
        reader.read(),
        new Promise<ReadableStreamReadResult<Uint8Array>>((resolve) =>
          setTimeout(() => resolve({ done: true, value: undefined }), 3500),
        ),
      ]);
      if (chunk.done) break;
      text += decoder.decode(chunk.value);
    }
    assert.ok(
      text.includes("S70"),
      "SSE must deliver the real provider change without browser-triggered ingestion",
    );
    abort.abort();
  } finally {
    abort?.abort();
    await x.dispose();
  }
});

test("reduced visibility hides original receipts, retries and SSE frames and keeps hidden updates out of cursors", async () => {
  const x = await connected({ stations: ["JFK", "LAX"] });
  let abort: AbortController | undefined;
  try {
    const actorId = (await x.c.request("/session")).body.actorId;
    const initial = (await x.control()).records[0];
    const other = {
      ...initial,
      externalId: "LAB200-2026-10-04-LAX-JFK",
      station: "LAX",
      data: { ...initial.data, gate: "L10", departureStation: "LAX", arrivalStation: "JFK", flightNumber: "200", operatingFlightNumber: "200", displayFlight: "LAB 200" },
    };
    await x.control({ record: other });
    const a = (
      await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    const snap = (
      await x.c.request(`${x.root}/connections/${a.id}/activate`, {})
    ).body.snapshot;
    const flight = snap.records.find((r: any) => r.station === "JFK");
    const request = {
      operationId: randomUUID(),
      command: "setGate",
      recordId: flight.id,
      generation: snap.generation,
      expectedRevision: 1,
      payload: { gate: "V10" },
    };
    await x.c.request(`${x.root}/commands`, request);
    let receipt: any;
    for (let n = 0; n < 60; n++) {
      await new Promise((r) => setTimeout(r, 15));
      receipt = (
        await x.c.request(`${x.root}/operations/${request.operationId}`)
      ).body;
      if (receipt.status === "confirmed") break;
    }
    assert.equal(receipt.status, "confirmed");
    await x.c.request(`${x.root}/grants`, {
      actorId,
      role: "facilitator",
      airlines: ["LAB"],
      stations: ["LAX"],
    });
    const narrowed = (await x.c.request(`${x.root}/snapshot`)).body;
    assert.deepEqual(
      narrowed.records.map((r: any) => r.station),
      ["LAX"],
    );
    assert.notEqual(narrowed.cursor.viewId, snap.cursor.viewId);
    assert.equal(
      (await x.c.request(`${x.root}/operations/${request.operationId}`)).status,
      404,
    );
    assert.equal(
      (await x.c.request(`${x.root}/commands`, request)).status,
      404,
    );
    abort = new AbortController();
    const stream = await fetch(x.h.base + `/api/v1${x.root}/events`, {
      headers: { Cookie: x.c.cookie },
      signal: abort.signal,
    });
    const reader = stream.body!.getReader();
    const frame = new TextDecoder().decode((await reader.read()).value);
    assert.ok(frame.includes('"operations":[]'));
    assert.ok(!frame.includes(request.operationId));
    abort.abort();
    initial.revision = 3;
    initial.data.gate = "HIDDEN";
    await x.control({ record: initial });
    await x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    assert.deepEqual(
      (await x.c.request(`${x.root}/snapshot`)).body.cursor,
      narrowed.cursor,
    );
    await x.c.request(`${x.root}/grants`, {
      actorId,
      role: "observer",
      airlines: ["LAB"],
      stations: ["LAX"],
    });
    assert.ok(
      !(await x.c.request(`${x.root}/snapshot`)).body.capabilities.includes(
        "flight.setGate",
      ),
    );
  } finally {
    abort?.abort();
    await x.dispose();
  }
});

test("late old synchronization remains staged after a source activation barrier", async () => {
  const x = await connected({ pollIntervalMs: 60000 });
  try {
    const a = (
      await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    await x.c.request(`${x.root}/connections/${a.id}/activate`, {});
    const b = (
      await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${x.root}/connections/${b.id}/sync`, {});
    const r = (await x.control()).records[0];
    r.revision = 2;
    r.data.gate = "LATE-OLD";
    await x.control({ record: r, holdChanges: true });
    const oldSync = x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    for (let i = 0; i < 60; i++) {
      if ((await x.control()).heldChanges) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal((await x.control()).heldChanges, 1);
    assert.equal(
      (await x.c.request(`${x.root}/connections/${b.id}/activate`, {})).status,
      200,
    );
    await x.control({ releaseChanges: true });
    assert.equal((await oldSync).status, 200);
    const connections = (await x.c.request(`${x.root}/connections`)).body
      .connections;
    assert.equal(connections.find((c: any) => c.id === a.id).active, false);
    assert.equal(
      connections.find((c: any) => c.id === a.id).dispatchPaused,
      true,
    );
    const snapshot = (await x.c.request(`${x.root}/snapshot`)).body;
    assert.equal(snapshot.connectionId, b.id);
    assert.equal(snapshot.records[0].data.gate, "A12");
    assert.equal(snapshot.generation, 2);
  } finally {
    await x.control({ releaseChanges: true });
    await x.dispose();
  }
});

test("withdrawn targets and credential rotation retain original request lookup without repeating dispatch", async () => {
  const x = await connected({ pollIntervalMs: 60000 });
  try {
    const a = (
      await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    const snap = (
      await x.c.request(`${x.root}/connections/${a.id}/activate`, {})
    ).body.snapshot;
    await x.control({ behavior: "pending" });
    const request = {
      operationId: randomUUID(),
      command: "setGate",
      recordId: snap.records[0].id,
      generation: snap.generation,
      expectedRevision: 1,
      payload: { gate: "W10" },
    };
    await x.c.request(`${x.root}/commands`, request);
    let receipt: any;
    for (let n = 0; n < 60; n++) {
      await new Promise((r) => setTimeout(r, 15));
      receipt = (
        await x.c.request(`${x.root}/operations/${request.operationId}`)
      ).body;
      if (receipt.status === "externallyaccepted") break;
    }
    assert.equal(receipt.status, "externallyaccepted");
    const inspection = await x.control();
    assert.equal(inspection.operations.length, 1);
    assert.equal(inspection.operations[0].status, "accepted");
    assert.deepEqual(inspection.effects, []);
    const r = inspection.records[0];
    r.deleted = true;
    r.revision = 2;
    await x.control({ record: r });
    await x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    assert.equal(
      (await x.c.request(`${x.root}/snapshot`)).body.records.length,
      0,
    );
    const rotated = await x.c.request(`${x.root}/connections/${a.id}/rotate`, {
      secretRef: "rotated",
    });
    assert.equal(rotated.body.configurationVersion, 2);
    assert.equal(rotated.body.checkpoint.cursor, 1);
    assert.equal(
      (await x.c.request(`${x.root}/connections/${a.id}/test`, {})).body.error
        .code,
      "SOURCE_AUTH_FAILED",
    );
    await x.control({
      resolveOperationId: inspection.operations[0].operationId,
    });
    const providerOutcome = await x.control();
    assert.equal(providerOutcome.operations.length, 1);
    assert.equal(providerOutcome.operations[0].operationId, inspection.operations[0].operationId);
    assert.equal(providerOutcome.operations[0].status, "rejected");
    assert.equal(providerOutcome.operations[0].code, "REVISION_CONFLICT");
    assert.deepEqual(providerOutcome.effects, []);
    const original = (await x.c.request(`${x.root}/operations/${request.operationId}`)).body;
    assert.equal(original.operationId, request.operationId);
    assert.equal(original.status, "rejected");
    assert.equal(original.code, "REVISION_CONFLICT");
    const retry = (await x.c.request(`${x.root}/commands`, request)).body;
    assert.equal(retry.operationId, request.operationId);
    assert.equal(retry.status, "rejected");
    assert.equal(retry.code, "REVISION_CONFLICT");
    assert.deepEqual((await x.control()).effects, []);
    const exported = (await x.c.request(`${x.root}/export`)).body;
    assert.ok(!JSON.stringify(exported).includes("provider-next-secret"));
  } finally {
    await x.dispose();
  }
});

test("an unreliable result lookup preserves unknown; absence of recovery capability disables writes", async () => {
  const x = await connected({ pollIntervalMs: 60000 });
  try {
    const a = (
      await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    const snap = (
      await x.c.request(`${x.root}/connections/${a.id}/activate`, {})
    ).body.snapshot;
    await x.control({ behavior: "lose-reply" });
    const request = {
      operationId: randomUUID(),
      command: "setGate",
      recordId: snap.records[0].id,
      generation: snap.generation,
      expectedRevision: 1,
      payload: { gate: "U10" },
    };
    await x.c.request(`${x.root}/commands`, request);
    let inspection: any;
    for (let i = 0; i < 60; i++) {
      inspection = await x.control();
      if (inspection.effects.length) break;
      await new Promise((r) => setTimeout(r, 15));
    }
    await new Promise((r) => setTimeout(r, 20));
    await x.control({ forgetOperationId: inspection.effects[0].operationId });
    const uncertain = await x.c.request(
      `${x.root}/operations/${request.operationId}`,
    );
    assert.equal(uncertain.body.status, "unknown");
    assert.equal(uncertain.body.code, "REMOTE_EFFECT_UNKNOWN");
    assert.equal(
      (await x.c.request(`${x.root}/commands`, request)).body.status,
      "unknown",
    );
    assert.equal((await x.control()).effects.length, 1);
  } finally {
    await x.dispose();
  }
  const read = await connected({
    capabilities: ["flight.read", "flight.setGate"],
  });
  try {
    const a = (
      await read.c.request(`${read.root}/connections`, {
        profileId: "controlled",
      })
    ).body;
    await read.c.request(`${read.root}/connections/${a.id}/sync`, {});
    const snap = (
      await read.c.request(`${read.root}/connections/${a.id}/activate`, {})
    ).body.snapshot;
    assert.ok(!snap.capabilities.includes("flight.setGate"));
    assert.equal(
      (
        await read.c.request(`${read.root}/commands`, {
          operationId: randomUUID(),
          command: "setGate",
          recordId: snap.records[0].id,
          generation: snap.generation,
          expectedRevision: 1,
          payload: { gate: "U11" },
        })
      ).body.error.code,
      "CAPABILITY_UNAVAILABLE",
    );
    assert.equal((await read.control()).effects.length, 0);
  } finally {
    await read.dispose();
  }
});

test("a broad actor cannot dispatch outside the active connection's scope", async () => {
  const x = await connected({
    stations: ["JFK", "LAX"],
    pollIntervalMs: 60000,
    narrowProfile: true,
  });
  try {
    const original = (await x.control()).records[0];
    await x.control({
      record: {
        ...original,
        externalId: "LAB200-LAX-20261004",
        station: "LAX",
        data: { ...original.data, gate: "L20", departureStation: "LAX", arrivalStation: "JFK", flightNumber: "200", operatingFlightNumber: "200", displayFlight: "LAB 200" },
      },
    });
    const narrow = (
      await x.c.request(`${x.root}/connections`, { profileId: "narrow" })
    ).body;
    await x.c.request(`${x.root}/connections/${narrow.id}/sync`, {});
    const narrowView = (
      await x.c.request(`${x.root}/connections/${narrow.id}/activate`, {})
    ).body.snapshot;
    const broadWorkspace = (
      await x.c.request(`/platform/tenants/${x.tenant.id}/workspaces`, {
        name: "Broad source desk",
        mode: "connected",
        airlines: ["LAB"],
        stations: ["JFK", "LAX"],
      })
    ).body;
    const broadRoot = `/platform/workspaces/${broadWorkspace.id}`;
    const broad = (
      await x.c.request(`${broadRoot}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${broadRoot}/connections/${broad.id}/sync`, {});
    const broadView = (
      await x.c.request(`${broadRoot}/connections/${broad.id}/activate`, {})
    ).body.snapshot;
    const foreign = broadView.records.find(
      (record: any) => record.station === "LAX",
    );
    assert.ok(foreign);
    assert.deepEqual(
      (await x.c.request(`${x.root}/snapshot`)).body.records.map(
        (record: any) => record.station,
      ),
      ["JFK"],
    );
    const operationId = randomUUID();
    const result = await x.c.request(`${x.root}/commands`, {
      operationId,
      command: "setGate",
      recordId: foreign.id,
      generation: narrowView.generation,
      expectedRevision: 1,
      payload: { gate: "L21" },
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.deepEqual(
      (await x.control()).effects,
      [],
      "No independent provider effect may escape the connection scope.",
    );
    assert.equal(result.status, 404);
    assert.equal(result.body.error.code, "RECORD_NOT_FOUND");
    assert.equal(
      (await x.c.request(`${x.root}/operations/${operationId}`)).status,
      404,
    );
  } finally {
    await x.dispose();
  }
});

test("a held bootstrap cannot erase newer shared facts committed by another active workspace", async () => {
  const x = await connected({ pollIntervalMs: 60000 });
  try {
    const a = (
      await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    await x.c.request(`${x.root}/connections/${a.id}/activate`, {});
    const workspace = (
      await x.c.request(`/platform/tenants/${x.tenant.id}/workspaces`, {
        name: "Other active desk",
        mode: "connected",
        airlines: ["LAB"],
        stations: ["JFK"],
      })
    ).body;
    const root = `/platform/workspaces/${workspace.id}`;
    const b = (
      await x.c.request(`${root}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${root}/connections/${b.id}/sync`, {});
    await x.c.request(`${root}/connections/${b.id}/activate`, {});
    const record = (await x.control()).records[0];
    record.revision = 2;
    record.data.gate = "PREVIOUS";
    await x.control({ record, delivery: "gap" });
    assert.equal(
      (await x.c.request(`${x.root}/connections/${a.id}/sync`, {})).body.error
        .code,
      "SOURCE_GAP",
    );
    await x.control({ delivery: "normal", holdChanges: true });
    const held = x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    for (let i = 0; i < 60; i++) {
      if ((await x.control()).heldChanges) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal((await x.control()).heldChanges, 1);
    await x.control({ holdChanges: false });
    record.revision = 3;
    record.data.gate = "CURRENT";
    await x.control({ record });
    await x.control({
      record: {
        ...record,
        externalId: "LAB300-JFK-20261004",
        revision: 1,
        data: { ...record.data, gate: "ADDED" },
      },
    });
    const newest = await x.c.request(`${root}/connections/${b.id}/sync`, {});
    assert.equal(newest.status, 200);
    assert.equal(newest.body.connection.checkpoint.cursor, 3);
    await x.control({ releaseChanges: true });
    const stale = await held;
    const current = (await x.c.request(`${root}/snapshot`)).body;
    assert.deepEqual(
      current.records.map((record: any) => record.data.gate).sort(),
      ["ADDED", "CURRENT"],
    );
    assert.equal(
      current.records.find((record: any) => record.data.gate === "CURRENT")
        .provenance.sourceRevision,
      3,
    );
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, "SOURCE_CHECKPOINT_STALE");
    const recovered = await x.c.request(
      `${x.root}/connections/${a.id}/sync`,
      {},
    );
    assert.equal(recovered.status, 200);
    assert.equal(recovered.body.connection.checkpoint.cursor, 3);
    // The same barrier must also fence an old epoch after another desk recovers a reset.
    record.revision = 4;
    record.data.gate = "OLD-EPOCH";
    await x.control({ record, delivery: "gap" });
    assert.equal(
      (await x.c.request(`${x.root}/connections/${a.id}/sync`, {})).body.error
        .code,
      "SOURCE_GAP",
    );
    await x.control({ delivery: "normal", holdChanges: true });
    const oldEpoch = x.c.request(`${x.root}/connections/${a.id}/sync`, {});
    for (let i = 0; i < 60; i++) {
      if ((await x.control()).heldChanges) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal((await x.control()).heldChanges, 1);
    await x.control({ holdChanges: false, reset: true });
    record.revision = 1;
    record.data.gate = "NEW-EPOCH";
    await x.control({ record });
    assert.equal(
      (await x.c.request(`${root}/connections/${b.id}/sync`, {})).body.error
        .code,
      "SOURCE_RESET",
    );
    const newEpoch = await x.c.request(`${root}/connections/${b.id}/sync`, {});
    assert.equal(newEpoch.status, 200);
    await x.control({ releaseChanges: true });
    assert.equal((await oldEpoch).body.error.code, "SOURCE_CHECKPOINT_STALE");
    const resetView = (await x.c.request(`${root}/snapshot`)).body;
    assert.equal(
      resetView.records.find(
        (entry: any) => entry.externalId === record.externalId,
      ).data.gate,
      "NEW-EPOCH",
    );
    const newSourceEpoch = newEpoch.body.connection.checkpoint.epoch;
    assert.equal(
      resetView.records.find(
        (entry: any) => entry.externalId === record.externalId,
      ).provenance.sourceEpoch,
      newSourceEpoch,
    );
    const finalRecovery = await x.c.request(
      `${x.root}/connections/${a.id}/sync`,
      {},
    );
    assert.equal(finalRecovery.status, 200);
    assert.equal(
      finalRecovery.body.connection.checkpoint.epoch,
      newSourceEpoch,
    );
  } finally {
    await x.control({ releaseChanges: true });
    await x.dispose();
  }
});

test("healthy empty synchronization updates live freshness without advancing record cursors", async () => {
  let wall = Date.parse("2026-10-04T12:00:00.000Z");
  const x = await connected({ pollIntervalMs: 60000, now: () => wall });
  let abort: AbortController | undefined;
  try {
    const connection = (
      await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${x.root}/connections/${connection.id}/sync`, {});
    const before = (
      await x.c.request(`${x.root}/connections/${connection.id}/activate`, {})
    ).body.snapshot;
    abort = new AbortController();
    const response = await fetch(x.h.base + `/api/v1${x.root}/events`, {
      headers: { Cookie: x.c.cookie },
      signal: abort.signal,
    });
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let events = decoder.decode((await reader.read()).value);
    assert.ok(events.includes("event: snapshot"));
    wall += 500;
    const fresh = new Date(wall).toISOString();
    assert.equal(
      (await x.c.request(`${x.root}/connections/${connection.id}/sync`, {}))
        .status,
      200,
    );
    const after = (await x.c.request(`${x.root}/snapshot`)).body;
    assert.deepEqual(after.cursor, before.cursor);
    assert.equal(after.sourceHealth.lastSuccessAt, fresh);
    assert.equal(
      after.records[0].provenance.sourceObservedAt,
      before.records[0].provenance.sourceObservedAt,
    );
    const chunk = await Promise.race([
      reader.read(),
      new Promise<ReadableStreamReadResult<Uint8Array>>((resolve) =>
        setTimeout(() => resolve({ done: true, value: undefined }), 900),
      ),
    ]);
    if (!chunk.done) events += decoder.decode(chunk.value);
    const statusFrame = events
      .split("\n\n")
      .find((frame) => frame.includes("event: source.status"));
    assert.ok(
      statusFrame,
      "Healthy synchronization must publish its freshness even when no fact changed.",
    );
    assert.ok(
      !statusFrame.startsWith("id:"),
      "Freshness metadata must not move the record cursor.",
    );
    const status = JSON.parse(statusFrame.split("\ndata: ")[1]);
    assert.equal(status.sourceHealth.lastSuccessAt, fresh);
    assert.equal(status.viewId, before.cursor.viewId);
    assert.equal(status.generation, before.generation);
  } finally {
    abort?.abort();
    await x.dispose();
  }
});

test("a current scoped administrator can discover and reconcile an expired actor's original request", async () => {
  let wall = Date.parse("2026-10-04T12:00:00.000Z");
  const x = await connected({ pollIntervalMs: 60000, now: () => wall });
  try {
    const worker = await x.h.client();
    const workerId = (await worker.request("/session")).body.actorId;
    await x.c.request(`/platform/tenants/${x.tenant.id}/memberships`, {
      actorId: workerId,
      role: "member",
    });
    await x.c.request(`${x.root}/grants`, {
      actorId: workerId,
      role: "airport-agent",
      airlines: ["LAB"],
      stations: ["JFK"],
    });
    const connection = (
      await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${x.root}/connections/${connection.id}/sync`, {});
    const snap = (
      await x.c.request(`${x.root}/connections/${connection.id}/activate`, {})
    ).body.snapshot;
    await x.control({ behavior: "pending" });
    const envelope = {
      operationId: randomUUID(),
      command: "setGate",
      recordId: snap.records[0].id,
      generation: snap.generation,
      expectedRevision: 1,
      payload: { gate: "ADMIN-1" },
    };
    await worker.request(`${x.root}/commands`, envelope);
    let pending: any;
    for (let i = 0; i < 60; i++) {
      await new Promise((resolve) => setTimeout(resolve, 15));
      pending = (
        await worker.request(`${x.root}/operations/${envelope.operationId}`)
      ).body;
      if (pending.status === "externallyaccepted") break;
    }
    assert.equal(pending.status, "externallyaccepted");
    wall += 86400000;
    const administrator = await x.h.client();
    await administrator.staff();
    const adminId = (await administrator.request("/session")).body.actorId;
    await x.c.request(`/platform/tenants/${x.tenant.id}/memberships`, {
      actorId: adminId,
      role: "tenant-admin",
    });
    await x.c.request(`${x.root}/grants`, {
      actorId: adminId,
      role: "facilitator",
      airlines: ["LAB"],
      stations: ["JFK"],
    });
    wall += 6 * 86400000 + 1000;
    assert.equal(
      (await worker.request(`${x.root}/operations/${envelope.operationId}`))
        .status,
      401,
    );
    const listed = await administrator.request(`${x.root}/operations`);
    assert.equal(listed.status, 200);
    assert.equal(listed.body.operations[0].operationId, envelope.operationId);
    const inspection = await x.control();
    await x.control({
      resolveOperationId: inspection.operations[0].operationId,
    });
    let reconciled: Awaited<ReturnType<typeof administrator.request>> | undefined;
    for (let attempt = 0; attempt < 100; attempt++) {
      reconciled = await administrator.request(
        `${x.root}/operations/${envelope.operationId}`,
      );
      assert.ok([200, 202].includes(reconciled.status), JSON.stringify(reconciled.body));
      assert.equal(reconciled.body.operationId, envelope.operationId);
      if (reconciled.body.status === "confirmed") break;
      assert.ok(
        ["unknown", "externallyaccepted"].includes(reconciled.body.status),
        JSON.stringify(reconciled.body),
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(reconciled?.body.status, "confirmed");
    assert.equal(
      (await administrator.request(`${x.root}/commands`, envelope)).body.error
        .code,
      "OPERATION_ID_REUSED",
    );
    assert.equal((await x.control()).effects.length, 1);
    assert.deepEqual(
      (await administrator.request(`${x.root}/operations`)).body.operations,
      [],
    );
  } finally {
    await x.dispose();
  }
});

test("connections share a durable tenant request budget instead of multiplying their allowance", async () => {
  const x = await connected({ pollIntervalMs: 60000 });
  try {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++)
      ids.push(
        (
          await x.c.request(`${x.root}/connections`, {
            profileId: "controlled",
          })
        ).body.id,
      );
    const rejected: any[] = [];
    for (let i = 0; i < 250; i++) {
      const response = await x.c.request(
        `${x.root}/connections/${ids[i % 5]}/test`,
        {},
      );
      if (response.status !== 200) rejected.push(response);
    }
    assert.equal(
      rejected.length,
      10,
      "A fifth connection must not manufacture another tenant request allowance.",
    );
    assert.ok(
      rejected.every(
        (response) =>
          response.status === 429 &&
          response.body.error.code === "SOURCE_TENANT_USAGE_LIMIT",
      ),
    );
    const diagnostics = (await x.c.request(`${x.root}/diagnostics`)).body;
    assert.equal(diagnostics.usage.tenant.requestsThisMinute, 240);
    assert.equal(diagnostics.limits.maxRequestsPerTenantMinute, 240);
    assert.equal((await x.control()).effects.length, 0);
  } finally {
    await x.dispose();
  }
});

test("tenant in-flight bounds fence a fifth source while another tenant stays healthy", async () => {
  const x = await connected({ pollIntervalMs: 60000 });
  try {
    const ids: string[] = [];
    for (let i = 0; i < 5; i++)
      ids.push(
        (
          await x.c.request(`${x.root}/connections`, {
            profileId: "controlled",
          })
        ).body.id,
      );
    await x.control({ holdChanges: true });
    const held = ids
      .slice(0, 4)
      .map((id) => x.c.request(`${x.root}/connections/${id}/sync`, {}));
    for (let i = 0; i < 100; i++) {
      if ((await x.control()).heldChanges === 4) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal((await x.control()).heldChanges, 4);
    assert.equal(
      (await x.c.request(`${x.root}/diagnostics`)).body.usage.tenant.inFlight,
      4,
    );
    const fenced = await x.c.request(
      `${x.root}/connections/${ids[4]}/sync`,
      {},
    );
    assert.equal(fenced.status, 429);
    assert.equal(fenced.body.error.code, "SOURCE_TENANT_BUSY");
    const tenant = (
      await x.c.request("/platform/tenants", { name: "Other bounded tenant" })
    ).body;
    const workspace = (
      await x.c.request(`/platform/tenants/${tenant.id}/workspaces`, {
        name: "Healthy tenant desk",
        mode: "connected",
        airlines: ["LAB"],
        stations: ["JFK"],
      })
    ).body;
    const root = `/platform/workspaces/${workspace.id}`;
    const connection = (
      await x.c.request(`${root}/connections`, { profileId: "controlled" })
    ).body;
    assert.equal(
      (await x.c.request(`${root}/connections/${connection.id}/test`, {}))
        .status,
      200,
    );
    assert.equal(
      (await x.c.request(`${root}/diagnostics`)).body.usage.tenant
        .requestsThisMinute,
      1,
    );
    await x.control({ releaseChanges: true });
    assert.ok(
      (await Promise.all(held)).every((response) => response.status === 200),
    );
    assert.equal(
      (await x.c.request(`${x.root}/diagnostics`)).body.usage.tenant.inFlight,
      0,
    );
  } finally {
    await x.control({ releaseChanges: true });
    await x.dispose();
  }
});

import { createServer } from "node:http";
test("oversized source streaming is cancelled before the provider closes its reply", async () => {
  let snapshotClosed = false;
  const provider = createServer((req, res) => {
    if (req.headers.authorization !== "Bearer streaming-secret") {
      res.writeHead(401);
      res.end();
      return;
    }
    if (req.url === "/snapshot") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.on("close", () => (snapshotClosed = true));
      res.write('{"epoch":"streaming","cursor":0,"complete":true,"records":[');
      res.write(Buffer.alloc(1_000_000, "x"));
      res.write(Buffer.alloc(1_000_000, "x"));
      res.write(Buffer.alloc(1_000_000, "x"));
      // Deliberately leave the reply open. A full response.text() waits for timeout.
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ snapshotClosed }));
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  const port = (provider.address() as { port: number }).port;
  const profile = {
    id: "stream",
    label: "Bounded streaming source",
    namespace: "streaming-source",
    tenantIds: ["*"],
    baseUrl: `http://127.0.0.1:${port}`,
    secretRef: "primary",
    secrets: { primary: "streaming-secret" },
    capabilities: ["flight.read"],
    airlines: ["LAB"],
    stations: ["JFK"],
  };
  const h = await harness({ integrationProfiles: [profile] });
  try {
    const c = await h.client();
    await c.staff();
    const tenant = (
      await c.request("/platform/tenants", { name: "Streaming tenant" })
    ).body;
    const workspace = (
      await c.request(`/platform/tenants/${tenant.id}/workspaces`, {
        name: "Streaming desk",
        mode: "connected",
        airlines: ["LAB"],
        stations: ["JFK"],
      })
    ).body;
    const root = `/platform/workspaces/${workspace.id}`;
    const connection = (
      await c.request(`${root}/connections`, { profileId: "stream" })
    ).body;
    const response = await c.request(
      `${root}/connections/${connection.id}/preview`,
      {},
    );
    assert.equal(response.status, 502);
    assert.equal(response.body.error.code, "SOURCE_RESPONSE_LIMIT");
    const inspection = await fetch(profile.baseUrl + "/inspection", {
      headers: { Authorization: "Bearer streaming-secret" },
    });
    assert.equal((await inspection.json()).snapshotClosed, true);
    assert.equal((await c.request(`${root}/snapshot`)).body.ready, false);
  } finally {
    await h.dispose();
    provider.closeAllConnections();
    await new Promise<void>((resolve) => provider.close(() => resolve()));
  }
});

for (const failure of ["gap", "malformed"] as const) {
  test(`a late ${failure} failure preserves retirement and newer connection configuration`, async () => {
    const x = await connected({ pollIntervalMs: 60000 });
    try {
      const old = (
        await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
      ).body;
      await x.c.request(`${x.root}/connections/${old.id}/sync`, {});
      await x.c.request(`${x.root}/connections/${old.id}/activate`, {});
      const record = (await x.control()).records[0];
      record.revision = 2;
      record.data.gate = "HELD-OLD";
      await x.control({
        record:
          failure === "malformed"
            ? { ...record, kind: "unsupported-kind" }
            : record,
        delivery: failure === "gap" ? "gap" : "normal",
        holdChanges: true,
      });
      const pending = x.c.request(`${x.root}/connections/${old.id}/sync`, {});
      for (let i = 0; i < 100; i++) {
        if ((await x.control()).heldChanges) break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.equal((await x.control()).heldChanges, 1);
      if (failure === "malformed")
        assert.equal(
          (
            await x.c.request(`${x.root}/connections/${old.id}/rotate`, {
              secretRef: "primary",
            })
          ).body.configurationVersion,
          2,
        );
      record.revision = 3;
      record.data.gate = "NEW-OWNER";
      await x.control({ holdChanges: false, delivery: "normal", record });
      const replacement = (
        await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
      ).body;
      await x.c.request(`${x.root}/connections/${replacement.id}/sync`, {});
      assert.equal(
        (
          await x.c.request(
            `${x.root}/connections/${replacement.id}/activate`,
            {},
          )
        ).status,
        200,
      );
      await x.control({ releaseChanges: true });
      assert.equal(
        (await pending).body.error.code,
        failure === "gap" ? "SOURCE_GAP" : "SOURCE_SCHEMA_INVALID",
      );
      const catalog = (await x.c.request(`${x.root}/connections`)).body
        .connections;
      const retired = catalog.find(
        (connection: any) => connection.id === old.id,
      );
      assert.equal(retired.active, false);
      assert.equal(retired.dispatchPaused, true);
      assert.equal(retired.generation, 1);
      if (failure === "malformed") {
        assert.equal(retired.configurationVersion, 2);
        assert.equal(retired.health.state, "healthy");
      }
      assert.equal(
        catalog.filter((connection: any) => connection.active).length,
        1,
      );
      record.revision = 4;
      record.data.gate = "OLD-RESYNC";
      await x.control({ record });
      let resync = await x.c.request(
        `${x.root}/connections/${old.id}/sync`,
        {},
      );
      if (resync.body.error?.code === "SOURCE_SCHEMA_INVALID")
        resync = await x.c.request(`${x.root}/connections/${old.id}/sync`, {});
      assert.equal(resync.status, 200);
      assert.equal(resync.body.connection.active, false);
      assert.equal(resync.body.connection.dispatchPaused, true);
      const view = (await x.c.request(`${x.root}/snapshot`)).body;
      assert.equal(view.connectionId, replacement.id);
      assert.equal(view.generation, 2);
      assert.equal(view.records[0].data.gate, "NEW-OWNER");
      assert.equal(view.records[0].provenance.connectionId, replacement.id);
      assert.equal(view.records[0].provenance.sourceRevision, 3);
    } finally {
      await x.control({ releaseChanges: true });
      await x.dispose();
    }
  });
}

import { request as httpRequest } from "node:http";
test("a delayed administration body cannot revive a retired source connection", async () => {
  const x = await connected({ pollIntervalMs: 60000 });
  try {
    const old = (
      await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${x.root}/connections/${old.id}/sync`, {});
    await x.c.request(`${x.root}/connections/${old.id}/activate`, {});
    const replacement = (
      await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${x.root}/connections/${replacement.id}/sync`, {});
    const req = httpRequest(
      x.h.base + `/api/v1${x.root}/connections/${old.id}/pause`,
      {
        method: "POST",
        headers: {
          Cookie: x.c.cookie,
          Origin: "http://127.0.0.1:4317",
          "X-CSRF-Token": x.c.csrf,
          "Content-Type": "application/json",
          "Transfer-Encoding": "chunked",
        },
      },
    );
    const response = new Promise<any>((resolve, reject) => {
      req.once("error", reject);
      req.once("response", (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () =>
          resolve({ status: res.statusCode, body: JSON.parse(text) }),
        );
      });
    });
    req.write('{"ingestionPaused":');
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(
      (
        await x.c.request(
          `${x.root}/connections/${replacement.id}/activate`,
          {},
        )
      ).status,
      200,
    );
    req.end("true}");
    const paused = await response;
    assert.equal(paused.status, 200);
    assert.equal(paused.body.ingestionPaused, true);
    const retired = (
      await x.c.request(`${x.root}/connections`)
    ).body.connections.find((connection: any) => connection.id === old.id);
    assert.equal(retired.active, false);
    assert.equal(retired.dispatchPaused, true);
    assert.equal(retired.generation, 1);
  } finally {
    await x.dispose();
  }
});

test("a delayed connectivity reply returns and preserves current retirement fences", async () => {
  const x = await connected({
    pollIntervalMs: 60000,
    healthReplyBarrier: true,
  });
  try {
    const old = (
      await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${x.root}/connections/${old.id}/sync`, {});
    await x.c.request(`${x.root}/connections/${old.id}/activate`, {});
    const replacement = (
      await x.c.request(`${x.root}/connections`, { profileId: "controlled" })
    ).body;
    await x.c.request(`${x.root}/connections/${replacement.id}/sync`, {});
    const pending = x.c.request(`${x.root}/connections/${old.id}/test`, {});
    for (let i = 0; i < 100; i++) {
      if ((await x.healthControl("held-health")).heldHealth) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal((await x.healthControl("held-health")).heldHealth, 1);
    await x.c.request(`${x.root}/connections/${replacement.id}/activate`, {});
    await x.healthControl("release-health");
    const result = await pending;
    assert.equal(result.status, 200);
    assert.equal(result.body.connection.active, false);
    assert.equal(result.body.connection.dispatchPaused, true);
    assert.equal(result.body.connection.generation, 1);
    const retired = (
      await x.c.request(`${x.root}/connections`)
    ).body.connections.find((connection: any) => connection.id === old.id);
    assert.equal(retired.active, false);
    assert.equal(retired.dispatchPaused, true);
    assert.equal(retired.health.connectivity, "healthy");
  } finally {
    await x.healthControl("release-health");
    await x.dispose();
  }
});
