import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hashStaffPassword } from "../apps/service/src/auth.ts";
import { LabClient, testPassword } from "../tests/api/helpers.ts";

const exec = promisify(execFile);
const name = `airline-acceptance-${randomUUID().slice(0, 8)}`;
const volume = `${name}-data`;
const image = process.env.OPS_CONTAINER_IMAGE ?? "airline-ops-lab:local";
const port = Number(process.env.OPS_CONTAINER_PORT ?? 4372);
const base = `http://127.0.0.1:${port}`;
const evidenceDir =
  process.env.OPS_EVIDENCE_DIR ??
  ".scratch/airline-operations-implementation/evidence";
const evidence: Record<string, unknown> = {
  date: new Date().toISOString(),
  image,
  origin: base,
  checks: [],
};
const checks = evidence.checks as string[];
async function docker(...args: string[]) {
  return (
    await exec("docker", args, { maxBuffer: 4 * 1024 * 1024 })
  ).stdout.trim();
}
async function healthy() {
  for (let n = 0; n < 100; n++) {
    try {
      const response = await fetch(base + "/health/ready");
      if (response.ok) return response.json();
    } catch {}
    await delay(100);
  }
  throw new Error(
    "Container did not become ready: " + (await docker("logs", name)),
  );
}
try {
  await docker("volume", "create", volume);
  await docker(
    "run",
    "-d",
    "--name",
    name,
    "-p",
    `127.0.0.1:${port}:4318`,
    "-e",
    `OPS_ORIGIN=${base}`,
    "-e",
    `OPS_STAFF_PASSWORD_HASH=${hashStaffPassword(testPassword)}`,
    "-v",
    `${volume}:/data`,
    image,
  );
  evidence.health = await healthy();
  assert.equal((await fetch(base + "/")).status, 200);
  const user = await docker("exec", name, "id", "-u");
  assert.notEqual(user, "0");
  checks.push(
    "One non-root container serves the real UI and ready SQLite/API.",
  );
  const client = await LabClient.create(base, base);
  await client.staff();
  await client.createRun("normal", "staff");
  await client.register();
  const actorId = (await client.request("/session")).body.actorId;
  const tenant = await client.request("/platform/tenants", {
    name: "Container customer",
  });
  assert.equal(tenant.status, 201);
  const workspace = await client.request(
    `/platform/tenants/${tenant.body.id}/workspaces`,
    {
      name: "Container demo",
      mode: "demo",
      airlines: ["LAB"],
      stations: ["JFK"],
    },
  );
  assert.equal(workspace.status, 201);
  assert.equal(
    (
      await client.request(`/platform/workspaces/${workspace.body.id}/grants`, {
        actorId,
        role: "facilitator",
        airlines: ["LAB"],
        stations: ["JFK"],
      })
    ).status,
    201,
  );
  const customerRun = await client.request("/runs", {
    kind: "staff",
    preset: "normal",
    workspaceId: workspace.body.id,
  });
  assert.equal(customerRun.status, 201);
  assert.equal(
    (await client.request(`/runs/${customerRun.body.runId}/context`)).body
      .tenantId,
    tenant.body.id,
  );
  checks.push(
    "The actual image provisions a tenant and scoped demo workspace through the public API without an external provider.",
  );
  const assignment = await client.seat("pax-001-leg-102", "20A");
  assert.equal(assignment.status, 200);
  const before = await client.snapshot();
  await docker("kill", "--signal", "KILL", name);
  await docker("start", name);
  evidence.restartHealth = await healthy();
  const restarted = await client.snapshot();
  assert.equal(restarted.runId, before.runId);
  assert.equal(
    restarted.state.passengerLegs.find((p) => p.id === "pax-001-leg-102")!.seat,
    "20A",
  );
  assert.equal(restarted.clock.state, "paused");
  assert.equal(
    Date.parse(restarted.clock.simulationTime),
    Date.parse(before.clock.simulationTime),
  );
  const retained = await client.request(
    `/runs/${client.runId}/operations/${assignment.body.operationId}`,
  );
  assert.deepEqual(retained.body, assignment.body);
  assert.equal(
    (await client.request(`/runs/${customerRun.body.runId}/context`)).body
      .workspaceId,
    workspace.body.id,
  );
  assert.ok(
    (await client.request("/platform/context")).body.workspaces.some(
      (w: { id: string }) => w.id === workspace.body.id,
    ),
  );
  checks.push(
    "SIGKILL then container restart keeps volume state and canonical receipt; SQLite writer lease releases across identical PID 1.",
  );
  const newAssignment = await client.seat("pax-002-leg-102", "20B");
  assert.equal(newAssignment.status, 200);
  checks.push("A new command commits after forced restart.");
  const duplicateName = `${name}-duplicate`;
  try {
    const result = await exec(
      "docker",
      [
        "run",
        "--rm",
        "--name",
        duplicateName,
        "-e",
        `OPS_ORIGIN=${base}`,
        "-v",
        `${volume}:/data`,
        image,
      ],
      { timeout: 10000, maxBuffer: 1024 * 1024 },
    );
    assert.fail("A second writer unexpectedly ran: " + result.stdout);
  } catch (error) {
    const details = error as Error & { stderr?: string; stdout?: string };
    assert.match(
      details.stderr ?? details.message,
      /Another authority process owns/,
    );
  } finally {
    await docker("rm", "-f", duplicateName).catch(() => {});
  }
  checks.push(
    "A second container over the same volume is rejected by the kernel-held writer lease.",
  );
  const resume = await client.command("resume");
  assert.equal(resume.status, 200);
  const startedAt = Date.parse((await client.snapshot()).clock.simulationTime);
  let running = await client.snapshot();
  for (
    let n = 0;
    n < 50 && Date.parse(running.clock.simulationTime) < startedAt + 4000;
    n++
  ) {
    await delay(100);
    running = await client.snapshot();
  }
  assert.equal(running.clock.state, "running");
  assert.ok(
    Date.parse(running.clock.simulationTime) >= startedAt + 4000,
    "The real clock must advance before graceful shutdown.",
  );
  await docker("stop", "--time", "10", name);
  const exit = await docker("inspect", "--format", "{{.State.ExitCode}}", name);
  assert.equal(exit, "0");
  await delay(300);
  await docker("start", name);
  await healthy();
  const afterStop = await client.snapshot();
  assert.equal(afterStop.clock.state, "paused");
  assert.ok(
    Date.parse(afterStop.clock.simulationTime) >=
      Date.parse(running.clock.simulationTime),
  );
  await delay(300);
  assert.equal(
    (await client.snapshot()).clock.simulationTime,
    afterStop.clock.simulationTime,
    "Downtime and restart must not advance the paused checkpoint.",
  );
  assert.deepEqual(
    (
      await client.request(
        `/runs/${client.runId}/operations/${resume.body.operationId}`,
      )
    ).body,
    resume.body,
  );
  assert.deepEqual(
    (
      await client.request(
        `/runs/${client.runId}/operations/${newAssignment.body.operationId}`,
      )
    ).body,
    newAssignment.body,
  );
  evidence.gracefulClock = {
    startedAt: new Date(startedAt).toISOString(),
    beforeStop: running.clock.simulationTime,
    afterRestart: afterStop.clock.simulationTime,
    stableAfterRestart: true,
  };
  checks.push(
    "Graceful stop settles an actually running clock, exits cleanly, and restarts at a stable paused checkpoint with retained receipts.",
  );
  evidence.imageId = await docker(
    "image",
    "inspect",
    "--format",
    "{{.Id}}",
    image,
  );
  evidence.result = "passed";
  await mkdir(evidenceDir, { recursive: true });
  await writeFile(
    join(evidenceDir, "container.json"),
    JSON.stringify(evidence, null, 2) + "\n",
  );
  console.info(JSON.stringify(evidence, null, 2));
} finally {
  await docker("rm", "-f", name).catch(() => {});
  await docker("volume", "rm", volume).catch(() => {});
}
