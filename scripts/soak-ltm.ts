/**
 * LTM pilot soak: one portable container, real elapsed time, public boundary only.
 *
 *   scripts/agent-env.sh pnpm soak:ltm --out <fresh-directory> [--smoke]
 *   scripts/agent-env.sh pnpm soak:ltm --verify <directory> [--smoke]
 *
 * The run provisions five pilot accounts offline, selects LTM Operations and
 * then sends only reads. A normal subscriber reconnects every 30 minutes, a
 * slow subscriber pauses between reads, and the service process is killed
 * once. The verifier recomputes every gate from <directory>/soak.json.
 * --smoke shortens the timings for a harness check; it can never pass the
 * acceptance policy. See docs/development/ltm-soak-runtime.md.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { environmentHealthSchema, flightArchiveListSchema, flightArchiveSchema, snapshotSchema } from "@airline/contracts";
import {
  evaluatePilotSoak, PILOT_SOAK_POLICY, renderPilotSoakReport,
  type PilotSoakPolicy, type PilotSoakRecord, type SoakSample, type SoakSubscriber,
} from "./lib/ltm-pilot-soak.ts";

const minute = 60_000;
export const SMOKE_POLICY: PilotSoakPolicy = {
  ...PILOT_SOAK_POLICY,
  durationMs: 12 * minute, interruptionAtMs: 4 * minute, sampleIntervalMs: 10_000,
  reconnectEveryMs: 3 * minute,
};
const operations = "/api/v1/app/operations";
const stations = ["JFK", "BOS", "ORD", "ATL"];

type Reply = { status: number; body: any };
interface Client { cookie: string; csrf: string; login(password: string, username: string): Promise<void>; request(path: string, body?: unknown, method?: string): Promise<Reply> }
interface Harness {
  id: string; imageId: string; base: string; signal: AbortSignal;
  Client: new () => Client;
  cli(script: string, args?: string[], input?: unknown): Promise<{ code: number; stdout: string; stderr: string }>;
  docker(argv: string[], options?: unknown): Promise<string>;
  createService(): Promise<void>; start(): Promise<void>;
  killAndRestart(): Promise<void>;
  protectSecret(value: string): void;
}

function log(message: string) { console.info(`[soak ${new Date().toISOString()}] ${message}`); }

/** Session wrapper: re-login after restart, count commands sent after setup. */
function account(h: Harness, username: string, password: string, counter: { from?: number; commands: number }) {
  const client = new h.Client();
  async function login() {
    await client.login(password, username);
    const session = await client.request("/api/v1/app/session"); assert.equal(session.status, 200);
    client.csrf = session.body.csrfToken;
  }
  async function request(path: string, body?: unknown, method?: string): Promise<Reply> {
    const verb = method ?? (body === undefined ? "GET" : "POST");
    if (verb !== "GET" && counter.from !== undefined && performance.now() >= counter.from) counter.commands++;
    const reply = await client.request(path, body, method);
    if (reply.status !== 401) return reply;
    await login();
    return client.request(path, body, method);
  }
  return { client, login, request };
}

/** Reads the run's SSE journal until stopped, reconnecting with the last cursor. */
function subscribe(h: Harness, session: ReturnType<typeof account>, runPath: string, name: SoakSubscriber["name"], afterSequence: number, policy: PilotSoakPolicy) {
  const record: SoakSubscriber = { name, connections: 0, sequences: [], committedOperations: [], recoveredEvents: 0, resyncRequired: 0, errors: [] };
  let cursor = afterSequence, stopped = false, connection: AbortController | undefined;
  const loop = (async () => {
    while (!stopped) {
      connection = new AbortController();
      const reconnectTimer = name === "normal" ? setTimeout(() => connection?.abort(), policy.reconnectEveryMs) : undefined;
      try {
        const response = await fetch(`${h.base}${runPath}/events?after=${cursor}`, {
          headers: { accept: "text/event-stream", origin: h.base, cookie: session.client.cookie },
          signal: AbortSignal.any([connection.signal, h.signal]),
        });
        if (response.status === 401) { await session.login(); continue; }
        assert.equal(response.status, 200, `${name} subscriber status ${response.status}`);
        record.connections++;
        const reader = response.body!.getReader(), decoder = new TextDecoder();
        let text = "";
        for (;;) {
          if (name === "slow") await delay(policy.slowReadDelayMs);
          const part = await reader.read(); if (part.done) break;
          text += decoder.decode(part.value, { stream: true });
          let end;
          while ((end = text.indexOf("\n\n")) >= 0) {
            const raw = text.slice(0, end); text = text.slice(end + 2);
            const event = raw.split("\n").find(line => line.startsWith("event: "))?.slice(7);
            const data = raw.split("\n").filter(line => line.startsWith("data: ")).map(line => line.slice(6)).join("\n");
            if (event === "resync.required") record.resyncRequired++;
            if (event !== "transaction" || !data) continue;
            const frame = JSON.parse(data) as { sequence: number; type: string; operationId: string };
            record.sequences.push(frame.sequence); cursor = frame.sequence;
            if (frame.type === "operation.committed") record.committedOperations.push(frame.operationId);
            if (frame.type === "run.recovered") record.recoveredEvents++;
          }
        }
      } catch (error) {
        if (stopped || h.signal.aborted) break;
        if (!(error instanceof Error && error.name === "AbortError")) record.errors.push(error instanceof Error ? error.message : String(error));
      } finally { clearTimeout(reconnectTimer); }
      if (!stopped) await delay(2_000);
    }
  })();
  return {
    record,
    get cursor() { return cursor; },
    async stop(throughSequence: number) {
      const deadline = performance.now() + 3 * minute;
      while (cursor < throughSequence && performance.now() < deadline) await delay(1_000);
      stopped = true; connection?.abort(); await loop;
      record.sequences = record.sequences.filter(sequence => sequence <= throughSequence);
    },
  };
}

function toSample(wallMs: number, latencyMs: number, body: unknown): SoakSample {
  const health = environmentHealthSchema.parse(body);
  const generation = health.generation;
  return {
    wallMs, latencyMs,
    health: {
      simulationMs: Date.parse(health.clock.simulationTime),
      observedWallMs: Date.parse(health.clock.observedWallTime),
      effectiveState: health.clock.effectiveState,
      maintenance: health.maintenance.active,
      faulted: health.scheduler.faulted,
      generationStatus: generation.availability === "available" ? generation.status : "unavailable",
      generationReason: generation.reason,
      horizonUntilMs: generation.continuousHorizonUntil ? Date.parse(generation.continuousHorizonUntil) : null,
      futureLegs: health.observedFlights.futureLegs,
      pending: health.work.pending, due: health.work.due, blocked: health.work.blocked, rejected: health.work.rejected,
      sequence: health.cursor.sequence,
    },
  };
}

async function countArchives(request: ReturnType<typeof account>["request"], runPath: string) {
  const entries: { flightLegId: string; retiredAt: string }[] = [];
  let query = "?limit=100";
  for (let page = 0; page < 1000; page++) {
    const reply = await request(`${runPath}/archives${query}`); assert.equal(reply.status, 200);
    const list = flightArchiveListSchema.parse(reply.body);
    entries.push(...list.entries);
    if (!list.nextBefore) return entries;
    query = `?limit=100&before=${list.nextBefore.retiredAt}&beforeFlight=${encodeURIComponent(list.nextBefore.flightLegId)}`;
  }
  throw Error("Archive listing exceeded 1000 pages.");
}

export function soakScenario(out: string, policy: PilotSoakPolicy) {
  return async function run(h: Harness): Promise<PilotSoakRecord> {
    const samplesPath = join(out, "samples.jsonl");
    // 1. Offline provisioning of the five pilot accounts and the LTM tenant.
    const roles = [
      { name: "administrator", role: "administrator", tenantRole: "tenant-admin" },
      { name: "facilitator", role: "facilitator", tenantRole: "member", participation: "facilitator" },
      { name: "desk", role: "airport-agent", tenantRole: "member", participation: "airport-agent" },
      { name: "observer", role: "observer", tenantRole: "member", participation: "observer" },
      { name: "member", role: "airport-agent", tenantRole: "member" },
    ];
    const accounts: (typeof roles[number] & { participation?: string; actorId: string; username: string; password: string })[] = [];
    async function offline(script: string, args: string[], input?: unknown) {
      const result = await h.cli(script, args, input);
      assert.equal(result.code, 0, `${script} ${args[0]} failed: ${result.stderr}`);
      return JSON.parse(result.stdout);
    }
    for (const role of roles) {
      const username = `ltm.${role.name}`, password = randomBytes(24).toString("hex"); h.protectSecret(password);
      const created = await offline("scripts/product-identity.ts", ["create", "--username", username], { name: `Soak ${role.name}`, email: `${username}@example.invalid`, password });
      accounts.push({ ...role, ...created, password });
    }
    const manifest = {
      version: 1, key: `soak-${h.id}`, carrier: "LTM", profile: "ltm-domestic-adults-v1", referenceTime: "2026-10-04T12:00:00.000Z", seed: 42,
      rollingTimetable: { version: 1, policy: "ltm-operations-v1", residentLegLimit: policy.futureLegLimit, pendingWorkLimit: policy.pendingWorkLimit, snapshotByteLimit: 16777216 },
      employees: accounts.map(a => ({ username: a.username, actorId: a.actorId, expectedRevision: 1, tenantRole: a.tenantRole,
        workspaces: ["operations", "scenarios"].map(environment => ({ environment, role: a.role, airlines: ["LTM"], stations, ...(a.participation ? { participation: a.participation } : {}) })) })),
    };
    const plan = await offline("scripts/provision-ltm.ts", ["plan"], manifest);
    const provisioned = await offline("scripts/provision-ltm.ts", ["apply", "--digest", plan.digest], manifest);
    assert.equal(provisioned.status, "complete");
    await h.createService(); await h.start();
    log("Service started; provisioning complete.");

    // 2. Select Operations and wait for a ready timetable.
    const counter: { from?: number; commands: number } = { commands: 0 };
    const byName = (name: string) => { const a = accounts.find(x => x.name === name)!; return account(h, a.username, a.password, counter); };
    const facilitator = byName("facilitator"), observer = byName("observer"), desk = byName("desk");
    for (const session of [facilitator, observer, desk]) await session.login();
    const environment = provisioned.workspaces.operations;
    const selected = await facilitator.request(`${operations}/environments/${environment.environmentId}/select`, {});
    assert.equal(selected.status, 200, JSON.stringify(selected.body));
    const runId: string = selected.body.runId, runPath = `${operations}/runs/${runId}`;
    const healthPath = `${operations}/environments/${environment.environmentId}/health?runId=${runId}`;
    const readyDeadline = performance.now() + 5 * minute;
    let initial: SoakSample | undefined;
    while (performance.now() < readyDeadline) {
      const reply = await facilitator.request(healthPath);
      if (reply.status === 200) { initial = toSample(Date.now(), 0, reply.body); if (initial.health!.generationStatus === "ready") break; }
      await delay(5_000);
    }
    assert.equal(initial?.health?.generationStatus, "ready", "Operations did not become ready within 5 minutes.");
    const retiredAtStart = (await countArchives(facilitator.request, runPath)).length;

    // 3. Unattended phase: reads, subscribers, one process kill.
    counter.from = performance.now();
    const unattendedFromMs = Date.now();
    const subscribers = [subscribe(h, observer, runPath, "normal", initial!.health!.sequence, policy), subscribe(h, desk, runPath, "slow", initial!.health!.sequence, policy)];
    const samples: SoakSample[] = [];
    const interruptions: PilotSoakRecord["interruptions"] = [];
    const serviceName = `airline-ui-platform-${h.id}-service`;
    const started = performance.now();
    let nextProgress = started;
    log(`Unattended phase started for ${(policy.durationMs / 3_600_000).toFixed(2)} h; run ${runId}.`);
    while (performance.now() - started < policy.durationMs + policy.sampleIntervalMs) {
      const tick = performance.now();
      if (!interruptions.length && tick - started >= policy.interruptionAtMs) {
        const sequenceBefore = [...samples].reverse().find(s => s.health)?.health!.sequence ?? 0;
        const requestedAtMs = Date.now();
        log("Killing the service process (SIGKILL) and restarting.");
        await h.killAndRestart();
        interruptions.push({ requestedAtMs, restartedAtMs: Date.now(), sequenceBefore });
      }
      const wallMs = Date.now();
      let sample: SoakSample;
      try {
        const reply = await facilitator.request(healthPath);
        sample = reply.status === 200 ? toSample(wallMs, Math.round(performance.now() - tick), reply.body) : { wallMs, latencyMs: Math.round(performance.now() - tick), error: `HTTP ${reply.status}` };
      } catch (error) { sample = { wallMs, latencyMs: Math.round(performance.now() - tick), error: error instanceof Error ? error.message : String(error) }; }
      try {
        const stats = await h.docker(["stats", "--no-stream", "--format", "{{json .}}", serviceName]);
        const used = /^([\d.]+)\s*([KMG]i?B)/.exec(JSON.parse(stats).MemUsage);
        if (used) sample.memoryBytes = Math.round(Number(used[1]) * ({ KiB: 2 ** 10, MiB: 2 ** 20, GiB: 2 ** 30, kB: 1e3, MB: 1e6, GB: 1e9 } as Record<string, number>)[used[2]!]!);
      } catch { /* memory is reported, not gated */ }
      samples.push(sample);
      await appendFile(samplesPath, JSON.stringify(sample) + "\n", { mode: 0o600 });
      if (tick >= nextProgress) {
        nextProgress += 10 * minute;
        log(`${((tick - started) / 3_600_000).toFixed(2)} h: ${sample.health ? `${sample.health.generationStatus}, seq ${sample.health.sequence}, pending ${sample.health.pending}` : sample.error}; subscribers at ${subscribers.map(s => s.cursor).join("/")}.`);
      }
      await delay(Math.max(0, policy.sampleIntervalMs - (performance.now() - tick)));
    }

    // 4. Final reads: head, subscribers caught up, export, archives.
    const head = environmentHealthSchema.parse((await facilitator.request(healthPath)).body).cursor.sequence;
    for (const subscriber of subscribers) await subscriber.stop(head);
    const exported = await facilitator.request(`${runPath}/export`); assert.equal(exported.status, 200);
    const finalSnapshot = snapshotSchema.parse(exported.body.finalSnapshot);
    const archives = await countArchives(facilitator.request, runPath);
    const inspected: PilotSoakRecord["archives"]["inspected"] = [];
    for (const entry of archives.slice(0, 5)) {
      const reply = await facilitator.request(`${runPath}/archives/${encodeURIComponent(entry.flightLegId)}`); assert.equal(reply.status, 200);
      const archive = flightArchiveSchema.parse(reply.body);
      const workStatuses: Record<string, number> = {}, terminalReasons: Record<string, number> = {};
      for (const work of archive.work) {
        workStatuses[work.status] = (workStatuses[work.status] ?? 0) + 1;
        if (work.terminalReason) terminalReasons[work.terminalReason] = (terminalReasons[work.terminalReason] ?? 0) + 1;
      }
      inspected.push({ flightLegId: entry.flightLegId, workStatuses, terminalReasons });
    }
    return {
      version: 1, kind: "ltm-pilot-soak", policy, startedAt: new Date(unattendedFromMs).toISOString(), finishedAt: new Date().toISOString(),
      image: { id: h.imageId }, source: { head: "", fingerprint: "" }, runId, unattendedFromMs, commandsAfterSetup: counter.commands,
      samples: [initial!, ...samples], subscribers: subscribers.map(s => s.record), interruptions,
      archives: { retiredAtStart, retiredAtEnd: archives.length, inspected },
      finalHeadSequence: head, finalState: finalSnapshot.state,
    };
  };
}

export async function verifySoakDirectory(directory: string, policy: PilotSoakPolicy = PILOT_SOAK_POLICY) {
  const record = JSON.parse(await readFile(join(directory, "soak.json"), "utf8")) as PilotSoakRecord;
  assert.equal(record.kind, "ltm-pilot-soak", "soak.json is not an LTM pilot soak record.");
  const evaluation = evaluatePilotSoak(record, policy);
  return { record, evaluation, report: renderPilotSoakReport(record, evaluation) };
}

async function main() {
  const args = process.argv.slice(2);
  const smoke = args.includes("--smoke");
  const policy = smoke ? SMOKE_POLICY : PILOT_SOAK_POLICY;
  const rest = args.filter(a => a !== "--smoke");
  if (rest[0] === "--verify" && rest[1] && rest.length === 2) {
    const { evaluation, report } = await verifySoakDirectory(resolve(rest[1]), policy);
    console.info(report);
    if (!evaluation.passed) process.exitCode = 1;
    return;
  }
  if (!(rest[0] === "--out" && rest[1] && rest.length === 2)) {
    console.info("Usage: soak-ltm.ts --out <fresh-directory> [--smoke] | --verify <directory> [--smoke]");
    process.exitCode = rest[0] === "--help" ? 0 : 2; return;
  }
  const out = resolve(rest[1]);
  await mkdir(out, { recursive: false, mode: 0o700 });
  // Keep the Mac awake: a sleeping host shows up as a sampler gap and fails the run.
  if (process.platform === "darwin") spawn("caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" }).unref();
  const head = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
  const { verifyUIPlatformContainer } = await import("./verify-ui-platform-container.mjs" as string);
  let record: PilotSoakRecord | undefined;
  const scenario = soakScenario(out, policy);
  const receipt = await verifyUIPlatformContainer({
    planPath: "docs/agents/acceptance/ltm-09.json", receiptFile: join(out, "container.json"), platformModules: true,
    deadlineMs: policy.durationMs + 60 * minute, requestBudget: Infinity,
    portableScenario: async (h: Harness) => { record = await scenario(h); return { kind: "ltm-pilot-soak", runId: record.runId }; },
  });
  if (!record) throw Error(`Container run ${receipt.result} before the soak finished; see ${join(out, "container.json")} and samples.jsonl.`);
  record.source = { head, fingerprint: receipt.source?.fingerprint ?? "" };
  await writeFile(join(out, "soak.json"), JSON.stringify(record) + "\n", { mode: 0o600, flag: "wx" });
  const { evaluation, report } = await verifySoakDirectory(out, policy);
  await writeFile(join(out, "report.md"), report, { mode: 0o600, flag: "wx" });
  console.info(report);
  if (receipt.result !== "passed" || !evaluation.passed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error instanceof Error ? error.stack ?? error.message : String(error)); process.exitCode = 1; });
}
