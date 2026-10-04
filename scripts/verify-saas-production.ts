import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { LabClient } from "../tests/api/helpers.js";
import { startProcess } from "../tests/system/process.js";

async function freePort() {
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  return address.port;
}

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exit = once(child, "exit");
  child.kill("SIGTERM");
  await exit;
}

const directory = await mkdtemp(join(tmpdir(), "airline-saas-production-"));
const providerPort = await freePort(),
  appPort = await freePort();
const providerBase = `http://127.0.0.1:${providerPort}`,
  appBase = `http://127.0.0.1:${appPort}`;
const dataToken = `Synthetic-production-${randomUUID()}`;
let app: Awaited<ReturnType<typeof startProcess>> | undefined;
const provider = spawn(
  process.execPath,
  ["--import", "tsx", resolve("apps/controlled-provider/src/main.ts")],
  {
    env: {
      ...process.env,
      CONTROLLED_PROVIDER_TOKEN: dataToken,
      CONTROLLED_PROVIDER_PORT: String(providerPort),
      CONTROLLED_PROVIDER_DATABASE: join(directory, "provider.sqlite"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
const checks: string[] = [];
try {
  let providerReady = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (provider.exitCode !== null)
      throw new Error(
        "The ordinary controlled provider exited before readiness.",
      );
    try {
      providerReady = (
        await fetch(providerBase + "/health", {
          headers: { Authorization: `Bearer ${dataToken}` },
        })
      ).ok;
    } catch {}
    if (providerReady) break;
    await delay(25);
  }
  assert.ok(providerReady, "The ordinary provider must become ready.");
  assert.equal(
    (
      await fetch(providerBase + "/control", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${dataToken}`,
          "Content-Type": "application/json",
        },
        body: "{}",
      })
    ).status,
    401,
  );
  checks.push(
    "The ordinary provider entry point uses an independent durable store and disables test controls.",
  );

  const configuration = join(directory, "source-profiles.json"),
    database = join(directory, "application.sqlite");
  await writeFile(
    configuration,
    JSON.stringify([
      {
        id: "production-smoke",
        label: "Synthetic production smoke",
        namespace: "production-smoke-account",
        tenantIds: ["*"],
        baseUrl: providerBase,
        secretRef: "synthetic-v1",
        secrets: { "synthetic-v1": dataToken },
        capabilities: ["flight.read", "flight.setGate", "operation.lookup"],
        airlines: ["LAB"],
        stations: ["JFK"],
        pollIntervalMs: 60000,
      },
    ]),
    { mode: 0o600 },
  );
  const environment = {
    OPS_INTEGRATION_PROFILES_FILE: configuration,
    NODE_ENV: "production",
  };
  app = await startProcess(database, appPort, appBase, environment);
  const html = await fetch(appBase + "/").then((response) => response.text());
  assert.match(html, /assets\//);
  const client = await LabClient.create(appBase, appBase);
  await client.staff();
  const tenant = (
    await client.request("/platform/tenants", {
      name: "Portable smoke customer",
    })
  ).body;
  const workspace = (
    await client.request(`/platform/tenants/${tenant.id}/workspaces`, {
      name: "Connected desk",
      mode: "connected",
      airlines: ["LAB"],
      stations: ["JFK"],
    })
  ).body;
  const root = `/platform/workspaces/${workspace.id}`,
    actorId = (await client.request("/session")).body.actorId;
  assert.equal(
    (
      await client.request(`${root}/grants`, {
        actorId,
        role: "facilitator",
        airlines: ["LAB"],
        stations: ["JFK"],
      })
    ).status,
    201,
  );
  const connection = (
    await client.request(`${root}/connections`, {
      profileId: "production-smoke",
    })
  ).body;
  assert.equal(
    (await client.request(`${root}/connections/${connection.id}/sync`, {}))
      .status,
    200,
  );
  const initial = (
    await client.request(`${root}/connections/${connection.id}/activate`, {})
  ).body.snapshot;
  assert.equal(initial.records[0].data.gate, "A12");
  const request = {
    operationId: randomUUID(),
    command: "setGate",
    recordId: initial.records[0].id,
    generation: initial.generation,
    expectedRevision: 1,
    payload: { gate: "P42" },
  };
  assert.equal(
    (await client.request(`${root}/commands`, request)).body.status,
    "localaccepted",
  );
  let receipt: { status: string; result?: { gate: string } } | undefined;
  for (let attempt = 0; attempt < 100; attempt++) {
    receipt = (
      await client.request(`${root}/operations/${request.operationId}`)
    ).body;
    if (receipt?.status === "confirmed") break;
    await delay(20);
  }
  assert.equal(receipt?.status, "confirmed");
  assert.equal(receipt?.result?.gate, "P42");
  assert.equal(
    (await client.request(`${root}/connections/${connection.id}/sync`, {}))
      .status,
    200,
  );
  const current = (await client.request(`${root}/snapshot`)).body;
  assert.equal(current.records[0].data.gate, "P42");
  assert.equal(current.records[0].provenance.sourceRevision, 2);
  assert.equal(
    (
      await client.request("/runs", {
        workspaceId: workspace.id,
        kind: "staff",
      })
    ).status,
    422,
  );
  assert.ok(
    !JSON.stringify((await client.request(`${root}/export`)).body).includes(
      dataToken,
    ),
  );
  checks.push(
    "One ordinary production application process serves built UI, tenant APIs, approved configuration, and a confirmed real HTTP provider mutation.",
  );

  await app.stop();
  app = await startProcess(database, appPort, appBase, environment);
  assert.equal(
    (
      await client.request(`${root}/commands`, {
        ...request,
        operationId: randomUUID(),
      })
    ).body.error.code,
    "DISPATCH_PAUSED",
  );
  assert.equal(
    (await client.request(`${root}/connections/${connection.id}/test`, {}))
      .status,
    200,
  );
  assert.equal(
    (
      await client.request(`${root}/connections/${connection.id}/pause`, {
        dispatchPaused: false,
      })
    ).body.error.code,
    "RECONCILIATION_REQUIRED",
  );
  assert.equal(
    (await client.request(`${root}/connections/${connection.id}/sync`, {}))
      .status,
    200,
  );
  assert.equal(
    (
      await client.request(`${root}/connections/${connection.id}/pause`, {
        dispatchPaused: false,
      })
    ).status,
    200,
  );
  assert.equal(
    (await client.request(`${root}/commands`, request)).body.status,
    "confirmed",
  );
  assert.equal(
    (await client.request(`${root}/snapshot`)).body.records[0].provenance
      .sourceRevision,
    2,
  );
  checks.push(
    "Ordinary restart fences new dispatch; connectivity alone does not resume it; synchronized original-request retry preserves one source revision change.",
  );

  const evidenceDir =
    process.env.OPS_EVIDENCE_DIR ?? ".scratch/airline-operations-saas/evidence";
  await mkdir(evidenceDir, { recursive: true });
  const evidence = { date: new Date().toISOString(), result: "passed", checks };
  await writeFile(
    join(evidenceDir, "production-smoke.json"),
    JSON.stringify(evidence, null, 2) + "\n",
  );
  console.info(JSON.stringify(evidence, null, 2));
} finally {
  if (app) await app.stop();
  await stop(provider);
  await rm(directory, { recursive: true, force: true });
}
