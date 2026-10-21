import {registerWorkLedgerScalar} from "../apps/service/src/work-ledger-json.js";
import assert from "node:assert/strict";
import { cpus, totalmem, tmpdir, platform, release, arch } from "node:os";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { chromium, expect, type Page } from "@playwright/test";
import { journalEventSchema } from "@airline/contracts";
import { LabClient } from "../tests/api/helpers.ts";
import { startProcess } from "../tests/system/process.ts";

const exec = promisify(execFile);
const directory = await mkdtemp(join(tmpdir(), "airline-measured-lab-"));
const databasePath = join(directory, "operations.sqlite");
const port = Number(process.env.OPS_PERF_PORT ?? 4391);
const base = `http://127.0.0.1:${port}`;
const service = await startProcess(databasePath, port, base, { OPS_LEGACY_UI: "1" });
const browser = await chromium.launch({ headless: true });
const commandMs: number[] = [],
  eventMs: number[] = [],
  renderedMs: number[] = [];
const errors: string[] = [],
  resources: { cpuPercent: number; rssMiB: number }[] = [];
const streams: { close: () => Promise<void> }[] = [];
const started = performance.now();
const percentile = (values: number[], p: number) =>
  Number(
    [...values]
      .sort((a, b) => a - b)
      [Math.max(0, Math.ceil(values.length * p) - 1)]!.toFixed(2),
  );
let resourceTimer: ReturnType<typeof setInterval> | undefined;
async function watch(client: LabClient) {
  const snapshot = await client.snapshot();
  let sequence = snapshot.cursor.sequence,
    lastTime = Date.parse(snapshot.clock.simulationTime);
  const controller = new AbortController();
  const response = await fetch(
    `${base}/api/v1/runs/${client.runId}/events?after=${sequence}&workstationId=${client.workstationId}`,
    { headers: { Cookie: client.cookie }, signal: controller.signal },
  );
  assert.equal(response.status, 200);
  const read = (async () => {
    const reader = response.body!.getReader();
    let buffer = "";
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += new TextDecoder().decode(chunk.value, { stream: true });
        let boundary: number;
        while ((boundary = buffer.indexOf("\n\n")) >= 0) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          if (!frame.includes("event: transaction")) continue;
          const data = JSON.parse(
            frame
              .split("\n")
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trim())
              .join("\n"),
          );
          const event = journalEventSchema.parse(data);
          if (event.sequence !== sequence + 1)
            errors.push(
              `Out-of-order ${client.runId}: ${sequence}->${event.sequence}`,
            );
          if (Date.parse(event.simulationTime) < lastTime)
            errors.push("Clock regression in live event.");
          sequence = event.sequence;
          lastTime = Date.parse(event.simulationTime);
          eventMs.push(Date.now() - Date.parse(event.wallTime));
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) errors.push(String(error));
    } finally {
      reader.releaseLock();
    }
  })();
  streams.push({
    close: async () => {
      controller.abort();
      await read;
    },
  });
}
async function browserDesk(client: LabClient, gate = false) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  await context.addCookies([
    {
      name: "ops_session",
      value: client.cookie.slice("ops_session=".length),
      url: base,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.addInitScript(
    (runId) => localStorage.setItem("airline-run", runId),
    client.runId,
  );
  await page.goto(base);
  await expect(
    page.getByRole("heading", { name: "Home", exact: true }),
  ).toBeVisible();
  if (gate) {
    await page
      .getByRole("button", { name: "Gate", exact: true })
      .first()
      .click();
    await expect(
      page.getByRole("heading", { name: "Gate · departure workspace" }),
    ).toBeVisible();
    await page
      .getByRole("textbox", { name: "Scan virtual boarding token" })
      .fill("retained performance draft");
  }
  return page;
}
async function assignment(client: LabClient, target: string, rendered?: Page) {
  const state = (await client.snapshot()).state;
  const passenger = state.passengerLegs.find(
    (p) => p.id === "pax-001-leg-102",
  )!;
  const seat = state.seats.find(
    (s) => s.flightLegId === passenger.flightLegId && s.label === target,
  )!;
  const start = performance.now();
  const result = await client.command(
    "assignSeat",
    { passengerLegId: passenger.id, seat: target },
    {
      passengerLegRevision: passenger.revision,
      targetSeatRevision: seat.revision,
    },
  );
  commandMs.push(performance.now() - start);
  assert.equal(
    result.body.outcome.status,
    "committed",
    JSON.stringify(result.body),
  );
  if (rendered) {
    await expect(
      rendered
        .getByRole("row")
        .filter({ has: rendered.getByText("Maya Rios", { exact: true }) })
        .getByRole("cell", { name: target, exact: true }),
    ).toBeVisible();
    renderedMs.push(performance.now() - start);
  }
}
try {
  const visitors: LabClient[] = [];
  for (let n = 0; n < 20; n++) {
    const client = await LabClient.create(base, base);
    await client.createRun();
    await client.register();
    await watch(client);
    assert.equal((await client.command("resume")).status, 200);
    visitors.push(client);
  }
  const staff = await LabClient.create(base, base);
  await staff.staff();
  await staff.createRun("normal", "staff");
  await staff.register();
  const gate = await LabClient.create(base, base);
  const invite = await staff.request(`/runs/${staff.runId}/invitations`, {
    role: "airport-agent",
  });
  const joined = await gate.request("/invitations/redeem", {
    token: invite.body.token,
  });
  gate.runId = joined.body.runId;
  await gate.register("gate");
  await staff.seat("pax-001-leg-102", "20A");
  await staff.accept("pax-001-leg-102");
  await watch(staff);
  await watch(gate);
  await staff.command("resume");
  await browserDesk(staff);
  const gatePage = await browserDesk(gate, true);
  resourceTimer = setInterval(() => {
    void exec("ps", ["-p", String(service.child.pid), "-o", "pcpu=,rss="])
      .then((result) => {
        const [cpu, rss] = result.stdout.trim().split(/\s+/).map(Number);
        resources.push({ cpuPercent: cpu!, rssMiB: rss! / 1024 });
      })
      .catch((error) => errors.push(String(error)));
  }, 1000);
  const measurementStart = performance.now();
  let rounds = 0;
  while (performance.now() - measurementStart < 35000) {
    const target = rounds % 2 === 0 ? "20B" : "20A";
    await Promise.all([
      ...visitors.map((client) => assignment(client, target)),
      assignment(staff, target, gatePage),
    ]);
    rounds++;
    await delay(500);
  }
  await expect(
    gatePage.getByRole("textbox", { name: "Scan virtual boarding token" }),
  ).toHaveValue("retained performance draft");
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    registerWorkLedgerScalar(database);
    const rows=database.prepare("SELECT r.id,r.work_count,s.value AS state,r.clock FROM runs r JOIN run_payloads s ON s.run_id=r.id AND s.kind='state' WHERE r.status=?").all("active");
    assert.equal(rows.length, 21);
    for (const row of rows) {
      const state = JSON.parse(String(row.state)),
        clock = JSON.parse(String(row.clock)),
        records=database.prepare("SELECT ordinal,value FROM run_work_read WHERE run_id=? ORDER BY ordinal").all(row.id!),
        pending=records.map((work,index)=>{assert.equal(work.ordinal,index);return JSON.parse(String(work.value));});
      assert.equal(records.length,row.work_count);
      const legs = state.passengerLegs.filter(
        (p: any) => p.flightLegId === "leg-102-20261004",
      );
      assert.equal(legs.length, 96);
      assert.equal(
        new Set(legs.filter((p: any) => p.seat).map((p: any) => p.seat)).size,
        legs.filter((p: any) => p.seat).length,
      );
      assert.ok(
        legs.filter((p: any) => p.accepted).length > 56,
        "Active runs must execute generated check-ins during the measured workload.",
      );
      assert.equal(
        pending.filter(
          (w: any) =>
            w.status === "pending" &&
            w.timeBasis === "simulation" &&
            Date.parse(w.dueTime) <= Date.parse(clock.simulationTime),
        ).length,
        0,
        "Due generated work must be settled.",
      );
    }
    assert.equal(
      database.prepare("PRAGMA integrity_check").get()!.integrity_check,
      "ok",
    );
  } finally {
    database.close();
  }
  assert.deepEqual(errors, []);
  const report = {
    date: new Date().toISOString(),
    machine: {
      platform: platform(),
      release: release(),
      architecture: arch(),
      cpu: cpus()[0]?.model,
      logicalCpus: cpus().length,
      memoryGiB: Number((totalmem() / 1024 ** 3).toFixed(2)),
      node: process.version,
    },
    workload: {
      activeVisitorRuns: 20,
      staffRuns: 1,
      staffWorkstations: 2,
      simulatedSpeed: 4,
      rounds,
      commandSamples: commandMs.length,
      liveEventSamples: eventMs.length,
      renderedCrossDeskSamples: renderedMs.length,
      measurementSeconds: Number(
        ((performance.now() - measurementStart) / 1000).toFixed(2),
      ),
      totalSeconds: Number(((performance.now() - started) / 1000).toFixed(2)),
    },
    command: {
      p50Ms: percentile(commandMs, 0.5),
      p95Ms: percentile(commandMs, 0.95),
      maxMs: percentile(commandMs, 1),
      targetMs: 500,
    },
    sseCommitToAppliedReader: {
      p95Ms: percentile(eventMs, 0.95),
      maxMs: percentile(eventMs, 1),
    },
    renderedCrossDesk: {
      p95Ms: percentile(renderedMs, 0.95),
      maxMs: percentile(renderedMs, 1),
      targetMs: 1000,
    },
    serviceResources: {
      maxRssMiB: Number(Math.max(...resources.map((r) => r.rssMiB)).toFixed(2)),
      sampledMaxCpuPercent: Math.max(...resources.map((r) => r.cpuPercent)),
    },
    consistency:
      "All 21 runs executed due generated check-ins, kept unique occupied seats and monotonic gap-free live streams; no browser errors or state violations.",
    limits:
      "Local lab measurement on one service process. Measures ordinary seat writes while clocks run, and real Gate rendering. This does not claim carrier throughput, long-term soak behavior, or cloud performance.",
  };
  const evidenceDir =
    process.env.OPS_EVIDENCE_DIR ??
    ".scratch/airline-operations-implementation/evidence";
  await mkdir(evidenceDir, { recursive: true });
  await writeFile(
    `${evidenceDir}/performance.json`,
    JSON.stringify(report, null, 2) + "\n",
  );
  console.info(JSON.stringify(report, null, 2));
  assert.ok(
    report.command.p95Ms <= 500,
    "Measured command p95 exceeded the lab target.",
  );
  assert.ok(
    report.renderedCrossDesk.p95Ms <= 1000,
    "Measured cross-desk rendering exceeded the lab target.",
  );
} finally {
  if (resourceTimer) clearInterval(resourceTimer);
  await browser.close();
  await Promise.all(streams.map((stream) => stream.close()));
  await service.stop();
  await rm(directory, { recursive: true, force: true });
}
