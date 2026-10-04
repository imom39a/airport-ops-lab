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
  const profile = {
    id: "controlled",
    label: "Controlled HTTP provider",
    namespace: "controlled-account",
    tenantIds: ["*"],
    baseUrl: base,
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
  const h = await harness({ integrationProfiles: [profile] });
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
    dispose: async () => {
      await h.dispose();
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
      data: { ...initial.data, gate: "L10" },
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
    assert.equal(
      (await x.c.request(`${x.root}/operations/${request.operationId}`)).body
        .status,
      "confirmed",
    );
    assert.equal((await x.control()).effects.length, 1);
    assert.equal(
      (await x.c.request(`${x.root}/commands`, request)).body.status,
      "confirmed",
    );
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
