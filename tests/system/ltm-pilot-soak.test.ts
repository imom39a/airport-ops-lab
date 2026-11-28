import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createInitialState } from "../../packages/domain/src/index.ts";
import type { Fixture } from "@airline/contracts";
import { evaluatePilotSoak, PILOT_SOAK_POLICY, type PilotSoakRecord, type SoakSample } from "../../scripts/lib/ltm-pilot-soak.ts";

const hour = 3_600_000;
const fixture = JSON.parse(readFileSync(new URL("../../docs/specifications/fixtures/domestic-departure-v1.json", import.meta.url), "utf8")) as Fixture;
const policy = PILOT_SOAK_POLICY;

/** A synthetic eight-hour record that passes every gate. Each test breaks one fact. */
function passingRecord(): PilotSoakRecord {
  const start = Date.parse("2026-11-24T00:00:00.000Z"), simulationStart = Date.parse("2026-10-04T12:00:00.000Z");
  const kill = start + policy.interruptionAtMs, restarted = kill + 20_000;
  const samples: SoakSample[] = [];
  let sequence = 100;
  for (let wall = start; wall <= start + policy.durationMs + policy.sampleIntervalMs; wall += policy.sampleIntervalMs) {
    const down = wall >= kill && wall < restarted;
    // Downtime does not advance simulation time.
    const simulation = simulationStart + (wall < kill ? wall - start : wall - start - (restarted - kill));
    sequence += 3;
    samples.push(down ? { wallMs: wall, latencyMs: 0, error: "fetch failed" } : {
      wallMs: wall, latencyMs: 12, memoryBytes: 200_000_000,
      health: { simulationMs: simulation, observedWallMs: wall + 7, effectiveState: "running", maintenance: false, faulted: false, generationStatus: "ready", generationReason: null,
        horizonUntilMs: simulation + 48 * hour, futureLegs: 40, pending: 300, due: 0, blocked: 0, rejected: 0, sequence },
    });
  }
  const head = sequence, sequences = Array.from({ length: head - 100 }, (_, i) => 101 + i);
  const committed = sequences.map(s => `op-${s}`);
  const subscriber = (name: "normal" | "slow", connections: number) =>
    ({ name, connections, sequences: [...sequences], committedOperations: [...committed], recoveredEvents: 1, resyncRequired: 0, errors: [] });
  return {
    version: 1, kind: "ltm-pilot-soak", policy: { ...policy }, startedAt: new Date(start).toISOString(), finishedAt: new Date(start + policy.durationMs).toISOString(),
    image: { id: "sha256:test" }, source: { head: "test", fingerprint: "test" }, runId: "run-test", unattendedFromMs: start, commandsAfterSetup: 0,
    samples, subscribers: [subscriber("normal", 17), subscriber("slow", 2)],
    interruptions: [{ requestedAtMs: kill, restartedAtMs: restarted, sequenceBefore: 400 }],
    archives: { retiredAtStart: 0, retiredAtEnd: 6, inspected: [{ flightLegId: "leg-1", workStatuses: { done: 20, cancelled: 3 }, terminalReasons: { ORIGIN_SERVICING_ENDED: 3 } }] },
    finalHeadSequence: head, finalState: createInitialState(fixture, { runId: "run-test" }),
  };
}
function failedGates(record: PilotSoakRecord) { return evaluatePilotSoak(record).gates.filter(g => !g.passed).map(g => g.id); }

test("a complete eight-hour record passes every gate and reports measurements", () => {
  const result = evaluatePilotSoak(passingRecord());
  assert.deepEqual(result.gates.filter(g => !g.passed), []);
  assert.equal(result.passed, true);
  assert.equal(result.report.flightsRetired, 6);
  assert.ok((result.report.elapsedHours as number) >= 8);
});

test("a shorter run fails duration", () => {
  const record = passingRecord(); record.samples = record.samples.filter(s => s.wallMs < record.samples[0]!.wallMs + 7 * hour);
  assert.ok(failedGates(record).includes("duration"));
});

test("a sampler gap over two minutes fails, as when the host sleeps", () => {
  const record = passingRecord(); record.samples.splice(200, 5);
  assert.deepEqual(failedGates(record), ["sampler-gaps"]);
});

test("unhealthy samples fail outside the recovery window but are tolerated inside it", () => {
  const record = passingRecord();
  const inside = record.samples.find(s => s.wallMs > record.interruptions[0]!.restartedAtMs + 60_000)!;
  inside.health!.generationStatus = "initializing";
  assert.deepEqual(failedGates(record), []);
  record.samples[50]!.health!.faulted = true;
  assert.deepEqual(failedGates(record), ["health"]);
});

test("a short horizon or long replenishment fails horizon", () => {
  const record = passingRecord(); const h = record.samples[30]!.health!; h.horizonUntilMs = h.simulationMs + 40 * hour;
  assert.deepEqual(failedGates(record), ["horizon"]);
  const streak = passingRecord();
  for (const sample of streak.samples.slice(20, 40)) { sample.health!.generationStatus = "degraded"; sample.health!.generationReason = "HORIZON_REPLENISHING"; }
  assert.deepEqual(failedGates(streak), ["horizon"]);
});

test("request latency does not count as drift; only server clock divergence does", () => {
  const record = passingRecord();
  record.samples.forEach((s, i) => { s.wallMs += (i % 2) * 7_000; s.latencyMs = 7_500; });
  assert.deepEqual(failedGates(record), []);
});

test("cumulative drift within one percent passes; beyond it fails", () => {
  const slow = (fraction: number) => {
    const record = passingRecord(); const base = record.samples[0]!.health!.simulationMs;
    for (const s of record.samples) if (s.health) s.health.simulationMs = base + (s.health.simulationMs - base) * (1 - fraction);
    return record;
  };
  assert.deepEqual(failedGates(slow(0.005)).filter(g => g === "clock-drift"), []);
  assert.ok(failedGates(slow(0.02)).includes("clock-drift"));
});

test("a run without an interruption or recovery event fails interruption", () => {
  const record = passingRecord(); for (const s of record.subscribers) s.recoveredEvents = 0;
  assert.deepEqual(failedGates(record), ["interruption"]);
  const none = passingRecord(); none.interruptions = [];
  assert.ok(failedGates(none).includes("interruption"));
});

test("subscriber gaps, repeats, missing reconnects or resync fail that subscriber", () => {
  const gap = passingRecord(); gap.subscribers[1]!.sequences.splice(10, 1);
  assert.deepEqual(failedGates(gap), ["subscriber-slow"]);
  const repeat = passingRecord(); repeat.subscribers[0]!.sequences.splice(10, 0, repeat.subscribers[0]!.sequences[9]!);
  assert.deepEqual(failedGates(repeat), ["subscriber-normal"]);
  const few = passingRecord(); few.subscribers[0]!.connections = 3;
  assert.deepEqual(failedGates(few), ["subscriber-normal"]);
  const resync = passingRecord(); resync.subscribers[1]!.resyncRequired = 1;
  assert.deepEqual(failedGates(resync), ["subscriber-slow"]);
});

test("a repeated committed operation or broken final state fails effects", () => {
  const record = passingRecord(); record.subscribers[0]!.committedOperations.push("op-101");
  assert.deepEqual(failedGates(record), ["effects"]);
  const broken = passingRecord(); (broken.finalState as { passengers: unknown[] }).passengers.push({ id: "ghost" });
  assert.deepEqual(failedGates(broken), ["effects"]);
});

test("commands after setup, no retirement or open archived work fail unattended retirement", () => {
  const command = passingRecord(); command.commandsAfterSetup = 1;
  assert.deepEqual(failedGates(command), ["unattended-retirement"]);
  const none = passingRecord(); none.archives.retiredAtEnd = 0;
  assert.deepEqual(failedGates(none), ["unattended-retirement"]);
  const open = passingRecord(); open.archives.inspected[0]!.workStatuses.pending = 1;
  assert.deepEqual(failedGates(open), ["unattended-retirement"]);
});

test("a record made under the smoke policy cannot pass the acceptance policy", () => {
  const record = passingRecord(); record.policy = { ...record.policy, durationMs: 12 * 60_000 };
  assert.ok(failedGates(record).includes("policy"));
});

test("the verifier CLI reruns the gates over a saved directory and exits by verdict", async t => {
  const directory = await mkdtemp(join(tmpdir(), "ltm-pilot-soak-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const run = () => spawnSync(process.execPath, ["--import", "tsx", "scripts/soak-ltm.ts", "--verify", directory], { encoding: "utf8", timeout: 30000 });
  await writeFile(join(directory, "soak.json"), JSON.stringify(passingRecord()));
  const passed = run();
  assert.equal(passed.status, 0, passed.stderr);
  assert.match(passed.stdout, /LTM pilot soak PASSED/);
  const failing = passingRecord(); failing.commandsAfterSetup = 2;
  await writeFile(join(directory, "soak.json"), JSON.stringify(failing));
  const failed = run();
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /\| unattended-retirement \| FAIL \|/);
});
