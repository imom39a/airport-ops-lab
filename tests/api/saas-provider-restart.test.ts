import test from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync, backup } from "node:sqlite";
import { LabClient } from "./helpers.js";
async function launch(
  kind: string,
  database: string,
  profiles: unknown[] = [],
) {
  const child = spawn(
    process.execPath,
    ["--import", "tsx", resolve("tests/support/integration-process.ts")],
    {
      env: {
        ...process.env,
        PROCESS_KIND: kind,
        PROCESS_DB: database,
        PROCESS_PROFILE: JSON.stringify(profiles),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stderr = "";
  child.stderr!.on("data", (b) => (stderr += b));
  const base = await new Promise<string>((resolve, reject) => {
    let text = "";
    const timer = setTimeout(
      () => reject(new Error(stderr || "Child start timeout")),
      5000,
    );
    child.once("exit", () => {
      clearTimeout(timer);
      reject(new Error(stderr || "Child exited"));
    });
    child.stdout!.on("data", (b) => {
      text += b;
      const line = text.split("\n")[0];
      try {
        const ready = JSON.parse(line);
        clearTimeout(timer);
        resolve(ready.base);
      } catch {}
    });
  });
  return { child, base };
}
async function kill(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exit = once(child, "exit");
  child.kill("SIGKILL");
  await exit;
}
async function control(base: string, body?: unknown) {
  const res = await fetch(base + (body ? "/control" : "/inspection"), {
    method: body ? "POST" : "GET",
    headers: {
      Authorization: "Bearer provider-control-secret",
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}
async function pollResult(c: LabClient, root: string, id: string) {
  let r: any;
  for (let i = 0; i < 100; i++) {
    r = (await c.request(`${root}/operations/${id}`)).body;
    if (["confirmed", "externallyaccepted", "unknown"].includes(r.status))
      return r;
    await new Promise((r) => setTimeout(r, 15));
  }
  return r;
}

test("real process kills preserve immutable dispatch and independent provider effects", async () => {
  const directory = await mkdtemp(join(tmpdir(), "airline-process-evidence-"));
  let source: Awaited<ReturnType<typeof launch>> | undefined;
  let app: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    const providerDb = join(directory, "provider.sqlite"),
      appDb = join(directory, "app.sqlite");
    source = await launch("provider", providerDb);
    const profile = {
      id: "controlled",
      label: "Independent process",
      namespace: "process-source",
      tenantIds: ["*"],
      baseUrl: source.base,
      secretRef: "primary",
      secrets: { primary: "provider-server-secret" },
      capabilities: ["flight.read", "flight.setGate", "operation.lookup"],
      airlines: ["LAB"],
      stations: ["JFK"],
      timeoutMs: 10000,
      pollIntervalMs: 60000,
    };
    app = await launch("app", appDb, [profile]);
    const c = await LabClient.create(app.base);
    await c.staff();
    const tenant = (
      await c.request("/platform/tenants", { name: "Restart airline" })
    ).body;
    const workspace = (
      await c.request(`/platform/tenants/${tenant.id}/workspaces`, {
        name: "Restart desk",
        mode: "connected",
        airlines: ["LAB"],
        stations: ["JFK"],
      })
    ).body;
    const root = `/platform/workspaces/${workspace.id}`;
    const actorId = (await c.request("/session")).body.actorId;
    await c.request(`${root}/grants`, {
      actorId,
      role: "facilitator",
      airlines: ["LAB"],
      stations: ["JFK"],
    });
    const connection = (
      await c.request(`${root}/connections`, { profileId: "controlled" })
    ).body;
    await c.request(`${root}/connections/${connection.id}/sync`, {});
    const snap = (
      await c.request(`${root}/connections/${connection.id}/activate`, {})
    ).body.snapshot;
    await control(source.base, { behavior: "hold-reply" });
    const request = {
      operationId: randomUUID(),
      command: "setGate",
      recordId: snap.records[0].id,
      generation: snap.generation,
      expectedRevision: 1,
      payload: { gate: "K80" },
    };
    const accepted = await c.request(`${root}/commands`, request);
    assert.equal(accepted.body.status, "localaccepted");
    let effects: any[] = [];
    for (let i = 0; i < 100; i++) {
      effects = (await control(source.base)).effects;
      if (effects.length) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.equal(effects[0]?.gate, "K80");
    await kill(app.child);
    app = await launch("app", appDb, [profile]);
    const recovered = await LabClient.create(app.base);
    recovered.cookie = c.cookie;
    recovered.csrf = c.csrf;
    const blocked = await recovered.request(`${root}/commands`, {
      ...request,
      operationId: randomUUID(),
      payload: { gate: "K81" },
    });
    assert.equal(blocked.body.error.code, "DISPATCH_PAUSED");
    assert.equal(
      (await recovered.request(`${root}/operations/${request.operationId}`))
        .body.status,
      "confirmed",
    );
    assert.equal((await control(source.base)).effects.length, 1);
    await kill(source.child);
    source = await launch("provider", providerDb);
    assert.equal((await control(source.base)).effects.length, 1);
    // The approved profile endpoint now differs. Old receipts retain their original endpoint.
    assert.equal(
      (await recovered.request(`${root}/commands`, request)).body.status,
      "confirmed",
    );
  } finally {
    if (app) await kill(app.child);
    if (source) await kill(source.child);
    await rm(directory, { recursive: true, force: true });
  }
});

test("stale backup restore fences new dispatch until source refresh and original result reconciliation", async () => {
  const directory = await mkdtemp(join(tmpdir(), "airline-restore-evidence-"));
  let source: Awaited<ReturnType<typeof launch>> | undefined;
  let app: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    const providerDb = join(directory, "provider.sqlite"),
      appDb = join(directory, "app.sqlite"),
      backupDb = join(directory, "saved.sqlite");
    source = await launch("provider", providerDb);
    const profile = {
      id: "controlled",
      label: "Restore source",
      namespace: "restore-source",
      tenantIds: ["*"],
      baseUrl: source.base,
      secretRef: "primary",
      secrets: { primary: "provider-server-secret" },
      capabilities: ["flight.read", "flight.setGate", "operation.lookup"],
      airlines: ["LAB"],
      stations: ["JFK"],
      pollIntervalMs: 60000,
    };
    app = await launch("app", appDb, [profile]);
    const c = await LabClient.create(app.base);
    await c.staff();
    const tenant = (
      await c.request("/platform/tenants", { name: "Restore airline" })
    ).body;
    const workspace = (
      await c.request(`/platform/tenants/${tenant.id}/workspaces`, {
        name: "Restore desk",
        mode: "connected",
        airlines: ["LAB"],
        stations: ["JFK"],
      })
    ).body;
    const root = `/platform/workspaces/${workspace.id}`;
    const actorId = (await c.request("/session")).body.actorId;
    await c.request(`${root}/grants`, {
      actorId,
      role: "facilitator",
      airlines: ["LAB"],
      stations: ["JFK"],
    });
    const connection = (
      await c.request(`${root}/connections`, { profileId: "controlled" })
    ).body;
    await c.request(`${root}/connections/${connection.id}/sync`, {});
    const snap = (
      await c.request(`${root}/connections/${connection.id}/activate`, {})
    ).body.snapshot;
    await control(source.base, { behavior: "pending" });
    const request = {
      operationId: randomUUID(),
      command: "setGate",
      recordId: snap.records[0].id,
      generation: snap.generation,
      expectedRevision: 1,
      payload: { gate: "T90" },
    };
    await c.request(`${root}/commands`, request);
    assert.equal(
      (await pollResult(c, root, request.operationId)).status,
      "externallyaccepted",
    );
    const reader = new DatabaseSync(appDb, { readOnly: true });
    try {
      await backup(reader, backupDb);
    } finally {
      reader.close();
    }
    const original = (await control(source.base)).operations[0].operationId;
    await control(source.base, {
      resolveOperationId: original,
      behavior: "normal",
    });
    assert.equal((await control(source.base)).effects.length, 1);
    await kill(app.child);
    await rm(appDb + "-wal", { force: true });
    await rm(appDb + "-shm", { force: true });
    await copyFile(backupDb, appDb);
    app = await launch("app", appDb, [profile]);
    const restored = await LabClient.create(app.base);
    restored.cookie = c.cookie;
    restored.csrf = c.csrf;
    assert.equal(
      (
        await restored.request(`${root}/commands`, {
          ...request,
          operationId: randomUUID(),
        })
      ).body.error.code,
      "DISPATCH_PAUSED",
    );
    await restored.request(`${root}/connections/${connection.id}/sync`, {});
    assert.equal(
      (
        await restored.request(`${root}/connections/${connection.id}/pause`, {
          dispatchPaused: false,
        })
      ).body.error.code,
      "RECONCILIATION_REQUIRED",
    );
    assert.equal(
      (await restored.request(`${root}/operations/${request.operationId}`)).body
        .status,
      "confirmed",
    );
    assert.equal(
      (
        await restored.request(`${root}/connections/${connection.id}/pause`, {
          dispatchPaused: false,
        })
      ).status,
      200,
    );
    assert.equal(
      (await restored.request(`${root}/commands`, request)).body.status,
      "confirmed",
    );
    assert.equal((await control(source.base)).effects.length, 1);
    const current = (await restored.request(`${root}/snapshot`)).body;
    assert.equal(current.records[0].data.gate, "T90");
    assert.equal(current.records[0].provenance.sourceRevision, 2);
  } finally {
    if (app) await kill(app.child);
    if (source) await kill(source.child);
    await rm(directory, { recursive: true, force: true });
  }
});

test("connectivity test cannot clear the startup reconciliation fence without a fresh source checkpoint", async () => {
  const directory = await mkdtemp(
    join(tmpdir(), "airline-readiness-evidence-"),
  );
  let source: Awaited<ReturnType<typeof launch>> | undefined;
  let app: Awaited<ReturnType<typeof launch>> | undefined;
  try {
    const appDb = join(directory, "app.sqlite");
    source = await launch("provider", join(directory, "provider.sqlite"));
    const profile = {
      id: "controlled",
      label: "Readiness source",
      namespace: "readiness-source",
      tenantIds: ["*"],
      baseUrl: source.base,
      secretRef: "primary",
      secrets: { primary: "provider-server-secret" },
      capabilities: ["flight.read", "flight.setGate", "operation.lookup"],
      airlines: ["LAB"],
      stations: ["JFK"],
      pollIntervalMs: 60000,
    };
    app = await launch("app", appDb, [profile]);
    const c = await LabClient.create(app.base);
    await c.staff();
    const tenant = (
      await c.request("/platform/tenants", { name: "Readiness airline" })
    ).body;
    const workspace = (
      await c.request(`/platform/tenants/${tenant.id}/workspaces`, {
        name: "Readiness desk",
        mode: "connected",
        airlines: ["LAB"],
        stations: ["JFK"],
      })
    ).body;
    const root = `/platform/workspaces/${workspace.id}`;
    const connection = (
      await c.request(`${root}/connections`, { profileId: "controlled" })
    ).body;
    await c.request(`${root}/connections/${connection.id}/sync`, {});
    await c.request(`${root}/connections/${connection.id}/activate`, {});
    await kill(app.child);
    app = await launch("app", appDb, [profile]);
    const restored = await LabClient.create(app.base);
    restored.cookie = c.cookie;
    restored.csrf = c.csrf;
    assert.equal(
      (await restored.request(`${root}/connections/${connection.id}/test`, {}))
        .status,
      200,
    );
    assert.equal(
      (
        await restored.request(`${root}/connections/${connection.id}/pause`, {
          dispatchPaused: false,
        })
      ).body.error.code,
      "RECONCILIATION_REQUIRED",
    );
    assert.equal(
      (await restored.request(`${root}/connections/${connection.id}/sync`, {}))
        .status,
      200,
    );
    assert.equal(
      (
        await restored.request(`${root}/connections/${connection.id}/pause`, {
          dispatchPaused: false,
        })
      ).status,
      200,
    );
  } finally {
    if (app) await kill(app.child);
    if (source) await kill(source.child);
    await rm(directory, { recursive: true, force: true });
  }
});
