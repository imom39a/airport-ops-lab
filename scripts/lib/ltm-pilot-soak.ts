/**
 * LTM pilot soak record and its pass/fail gates.
 *
 * The runner (scripts/soak-ltm.ts) writes one JSON record. The verifier reruns
 * evaluatePilotSoak() over that saved record, so every verdict can be
 * recomputed from the evidence alone. Policy values come from the
 * 2026-11-23 re-scope decision (docs/adr/0017-rescope-ltm-pilot-soak.md).
 */
import { assertInvariants } from "../../packages/domain/src/index.ts";
import type { OperationalState } from "@airline/contracts";

const hour = 3_600_000;

export const PILOT_SOAK_POLICY = {
  version: 1,
  durationMs: 8 * hour,
  interruptionAtMs: 3 * hour,
  sampleIntervalMs: 30_000,
  maxSampleGapMs: 120_000,
  maxDriftFraction: 0.01,
  recoveryWindowMs: 300_000,
  maxReplenishingMs: 300_000,
  minHorizonMs: 47 * hour,
  futureLegLimit: 48,
  pendingWorkLimit: 12_000,
  reconnectEveryMs: 30 * 60_000,
  slowReadDelayMs: 5_000,
} as const;
export type PilotSoakPolicy = { [K in keyof typeof PILOT_SOAK_POLICY]: number };

/** One sampler tick. `health` is absent when the service did not answer. */
export interface SoakSample {
  wallMs: number;
  latencyMs: number;
  error?: string;
  health?: {
    simulationMs: number;
    /** Server wall clock in the same health response as simulationMs. */
    observedWallMs: number;
    effectiveState: "running" | "paused";
    maintenance: boolean;
    faulted: boolean;
    generationStatus: "initializing" | "ready" | "degraded" | "unavailable";
    generationReason: string | null;
    horizonUntilMs: number | null;
    futureLegs: number;
    pending: number;
    due: number;
    blocked: number;
    rejected: number;
    sequence: number;
  };
  memoryBytes?: number;
}

export interface SoakSubscriber {
  name: "normal" | "slow";
  connections: number;
  /** Every transaction sequence received, in arrival order, across reconnects. */
  sequences: number[];
  /** operationId of each operation.committed event, in arrival order. */
  committedOperations: string[];
  recoveredEvents: number;
  resyncRequired: number;
  errors: string[];
}

export interface SoakInterruption {
  requestedAtMs: number;
  restartedAtMs: number;
  /** Health sequence immediately before the kill; later events must continue from it. */
  sequenceBefore: number;
}

export interface SoakArchiveCheck {
  retiredAtStart: number;
  retiredAtEnd: number;
  inspected: { flightLegId: string; workStatuses: Record<string, number>; terminalReasons: Record<string, number> }[];
}

export interface PilotSoakRecord {
  version: 1;
  kind: "ltm-pilot-soak";
  policy: PilotSoakPolicy;
  startedAt: string;
  finishedAt: string;
  image: { id: string };
  source: { head: string; fingerprint: string };
  runId: string;
  /** Wall time when setup finished; every later request must be a read. */
  unattendedFromMs: number;
  /** Non-GET requests sent after unattendedFromMs (excluding logins). */
  commandsAfterSetup: number;
  samples: SoakSample[];
  subscribers: SoakSubscriber[];
  interruptions: SoakInterruption[];
  archives: SoakArchiveCheck;
  finalHeadSequence: number;
  finalState: unknown;
}

export interface SoakGate { id: string; passed: boolean; detail: string }
export interface SoakEvaluation { passed: boolean; gates: SoakGate[]; report: Record<string, unknown> }

function healthy(sample: SoakSample) {
  const h = sample.health;
  return !!h && !h.faulted && !h.maintenance && h.effectiveState === "running" &&
    (h.generationStatus === "ready" || (h.generationStatus === "degraded" && h.generationReason === "HORIZON_REPLENISHING"));
}

function percentile(values: number[], p: number) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

function duplicates<T>(values: T[]) {
  const seen = new Set<T>(), repeated = new Set<T>();
  for (const value of values) (seen.has(value) ? repeated : seen).add(value);
  return [...repeated];
}

/** Recompute every gate from a saved record. Pure: no I/O, no clock. */
export function evaluatePilotSoak(record: PilotSoakRecord, policy: PilotSoakPolicy = PILOT_SOAK_POLICY): SoakEvaluation {
  const gates: SoakGate[] = [];
  const gate = (id: string, passed: boolean, detail: string) => gates.push({ id, passed, detail });
  const samples = [...record.samples].sort((a, b) => a.wallMs - b.wallMs);
  const first = samples[0], last = samples.at(-1);
  const elapsed = first && last ? last.wallMs - first.wallMs : 0;

  gate("policy", JSON.stringify(record.policy) === JSON.stringify(policy),
    "The record uses the declared soak policy.");

  gate("duration", elapsed >= policy.durationMs,
    `Sampled ${(elapsed / hour).toFixed(2)} h of a required ${(policy.durationMs / hour).toFixed(2)} h.`);

  let maxGap = 0;
  for (let i = 1; i < samples.length; i++) maxGap = Math.max(maxGap, samples[i]!.wallMs - samples[i - 1]!.wallMs);
  gate("sampler-gaps", samples.length > 1 && maxGap <= policy.maxSampleGapMs,
    `Largest gap between samples is ${Math.round(maxGap / 1000)} s (limit ${policy.maxSampleGapMs / 1000} s). A larger gap usually means the host slept.`);

  // Samples inside a recovery window may be unavailable or unhealthy.
  const recovering = (wallMs: number) => record.interruptions.some(i =>
    wallMs >= i.requestedAtMs && wallMs <= i.restartedAtMs + policy.recoveryWindowMs);
  const unhealthy = samples.filter(s => !recovering(s.wallMs) && !healthy(s));
  gate("health", samples.length > 0 && unhealthy.length === 0,
    unhealthy.length
      ? `${unhealthy.length} unhealthy samples outside recovery; first at ${new Date(unhealthy[0]!.wallMs).toISOString()} (${unhealthy[0]!.error ?? JSON.stringify(unhealthy[0]!.health)}).`
      : "Every sample outside recovery windows was running, ready and unfaulted.");

  let replenishingSince: number | undefined, longestReplenishing = 0;
  for (const sample of samples) {
    const replenishing = sample.health?.generationReason === "HORIZON_REPLENISHING";
    if (replenishing) replenishingSince ??= sample.wallMs; else replenishingSince = undefined;
    if (replenishingSince !== undefined) longestReplenishing = Math.max(longestReplenishing, sample.wallMs - replenishingSince);
  }
  const shortHorizon = samples.filter(s => healthy(s) && !recovering(s.wallMs) &&
    (s.health!.horizonUntilMs === null || s.health!.horizonUntilMs - s.health!.simulationMs < policy.minHorizonMs));
  gate("horizon", shortHorizon.length === 0 && longestReplenishing <= policy.maxReplenishingMs,
    `${shortHorizon.length} samples below the ${policy.minHorizonMs / hour} h horizon; longest replenishing streak ${Math.round(longestReplenishing / 1000)} s (limit ${policy.maxReplenishingMs / 1000} s).`);

  const maxLegs = Math.max(0, ...samples.map(s => s.health?.futureLegs ?? 0));
  const maxPending = Math.max(0, ...samples.map(s => s.health?.pending ?? 0));
  gate("bounded-graph", maxLegs <= policy.futureLegLimit && maxPending <= policy.pendingWorkLimit,
    `Peak future legs ${maxLegs} (limit ${policy.futureLegLimit}); peak pending work ${maxPending} (limit ${policy.pendingWorkLimit}).`);

  // Drift: within each uninterrupted run of healthy samples, compare how far
  // simulation time and the server's own wall clock advanced. Both come from
  // the same health response, so request latency does not add noise. Downtime
  // is excluded: the declared clock policy does not advance simulation time
  // while the service is stopped.
  let driftMs = 0, comparedMs = 0;
  const closeSegment = (a?: SoakSample, b?: SoakSample) => {
    if (!a || !b || a === b) return;
    const wall = b.health!.observedWallMs - a.health!.observedWallMs, simulation = b.health!.simulationMs - a.health!.simulationMs;
    driftMs += Math.abs(simulation - wall); comparedMs += wall;
  };
  let segmentStart: SoakSample | undefined, previous: SoakSample | undefined;
  for (const sample of samples) {
    const straddles = previous && record.interruptions.some(x => previous!.wallMs <= x.restartedAtMs && sample.wallMs >= x.requestedAtMs);
    if (!healthy(sample) || straddles) { closeSegment(segmentStart, previous); segmentStart = undefined; previous = undefined; }
    if (!healthy(sample)) continue;
    segmentStart ??= sample; previous = sample;
  }
  closeSegment(segmentStart, previous);
  const driftFraction = comparedMs ? driftMs / comparedMs : 1;
  gate("clock-drift", comparedMs >= policy.durationMs * 0.9 && driftFraction <= policy.maxDriftFraction,
    `Cumulative drift ${Math.round(driftMs)} ms over ${(comparedMs / hour).toFixed(2)} h compared = ${(driftFraction * 100).toFixed(3)}% (limit ${(policy.maxDriftFraction * 100).toFixed(1)}%).`);

  const recoveredWithin = record.interruptions.map(x => {
    const ok = samples.find(s => s.wallMs >= x.restartedAtMs && healthy(s));
    return ok ? ok.wallMs - x.restartedAtMs : Infinity;
  });
  const recoveredEvents = Math.max(0, ...record.subscribers.map(s => s.recoveredEvents));
  gate("interruption", record.interruptions.length >= 1 &&
    recoveredWithin.every(ms => ms <= policy.recoveryWindowMs) && recoveredEvents === record.interruptions.length,
    `${record.interruptions.length} process kills; healthy again after ${recoveredWithin.map(ms => Number.isFinite(ms) ? `${Math.round(ms / 1000)} s` : "never").join(", ") || "n/a"}; ${recoveredEvents} run.recovered events observed.`);

  for (const subscriber of record.subscribers) {
    const problems: string[] = [];
    const repeated = duplicates(subscriber.sequences);
    if (repeated.length) problems.push(`${repeated.length} repeated sequences`);
    for (let i = 1; i < subscriber.sequences.length; i++)
      if (subscriber.sequences[i] !== subscriber.sequences[i - 1]! + 1) { problems.push(`gap after ${subscriber.sequences[i - 1]}`); break; }
    if (subscriber.sequences.at(-1) !== record.finalHeadSequence) problems.push(`ended at ${subscriber.sequences.at(-1)} not head ${record.finalHeadSequence}`);
    if (subscriber.resyncRequired) problems.push(`${subscriber.resyncRequired} resync.required`);
    // Planned reconnects drift with retry delays and the restart, so allow two fewer.
    const plannedReconnects = subscriber.name === "normal" ? Math.max(1, Math.floor(policy.durationMs / policy.reconnectEveryMs) - 2) : 0;
    const minimumConnections = 1 + record.interruptions.length + plannedReconnects;
    if (subscriber.connections < minimumConnections) problems.push(`${subscriber.connections} connections (expected at least ${minimumConnections})`);
    gate(`subscriber-${subscriber.name}`, problems.length === 0 && subscriber.sequences.length > 0,
      problems.length ? problems.join("; ") : `${subscriber.sequences.length} contiguous events over ${subscriber.connections} connections.`);
  }
  if (!record.subscribers.some(s => s.name === "normal") || !record.subscribers.some(s => s.name === "slow"))
    gate("subscribers-present", false, "Both the normal and slow subscriber must be recorded.");

  const committed = record.subscribers.find(s => s.name === "normal")?.committedOperations ?? [];
  const repeatedEffects = duplicates(committed);
  let invariantError: string | undefined;
  try { assertInvariants(record.finalState as OperationalState); } catch (error) { invariantError = error instanceof Error ? error.message : String(error); }
  gate("effects", committed.length > 0 && repeatedEffects.length === 0 && invariantError === undefined,
    `${committed.length} committed operations, ${repeatedEffects.length} committed more than once; final state invariants ${invariantError ? `FAILED: ${invariantError}` : "hold"}.`);

  const retired = record.archives.retiredAtEnd - record.archives.retiredAtStart;
  const openArchived = record.archives.inspected.filter(a => (a.workStatuses.pending ?? 0) + (a.workStatuses.blocked ?? 0) > 0);
  gate("unattended-retirement", record.commandsAfterSetup === 0 && retired >= 1 && record.archives.inspected.length >= 1 && openArchived.length === 0,
    `${record.commandsAfterSetup} commands after setup; ${retired} flights retired; ${record.archives.inspected.length} archives inspected, ${openArchived.length} with pending or blocked work.`);

  const latencies = samples.filter(s => s.health).map(s => s.latencyMs);
  const memory = samples.map(s => s.memoryBytes).filter((v): v is number => typeof v === "number");
  const terminalReasons: Record<string, number> = {};
  for (const archive of record.archives.inspected)
    for (const [reason, count] of Object.entries(archive.terminalReasons)) terminalReasons[reason] = (terminalReasons[reason] ?? 0) + count;
  const report = {
    elapsedHours: Number((elapsed / hour).toFixed(3)),
    samples: samples.length,
    healthLatencyMs: { p50: percentile(latencies, 50), p95: percentile(latencies, 95), max: latencies.length ? Math.max(...latencies) : null },
    memoryBytes: { first: memory[0] ?? null, last: memory.at(-1) ?? null, max: memory.length ? Math.max(...memory) : null },
    backlog: { peakPending: maxPending, peakDue: Math.max(0, ...samples.map(s => s.health?.due ?? 0)), peakBlocked: Math.max(0, ...samples.map(s => s.health?.blocked ?? 0)) },
    driftFraction: Number(driftFraction.toFixed(6)),
    events: record.finalHeadSequence,
    committedOperations: committed.length,
    flightsRetired: retired,
    archivedTerminalReasons: terminalReasons,
  };
  return { passed: gates.every(g => g.passed), gates, report };
}

/** Human-readable summary for report.md. */
export function renderPilotSoakReport(record: PilotSoakRecord, evaluation: SoakEvaluation) {
  const lines = [
    `# LTM pilot soak ${evaluation.passed ? "PASSED" : "FAILED"}`,
    "",
    `Run ${record.runId}, ${record.startedAt} to ${record.finishedAt}. Source ${record.source.head}. Image ${record.image.id}.`,
    "",
    "| Gate | Result | Detail |",
    "| --- | --- | --- |",
    ...evaluation.gates.map(g => `| ${g.id} | ${g.passed ? "pass" : "FAIL"} | ${g.detail.replaceAll("|", "\\|")} |`),
    "",
    "## Measurements",
    "",
    "```json",
    JSON.stringify(evaluation.report, null, 2),
    "```",
    "",
  ];
  return lines.join("\n");
}
