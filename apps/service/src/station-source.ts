import { nativeOperatingCarrier } from "@airline/contracts";
import type { Snapshot } from "@airline/contracts";
import type { IntegrationContext, IntegrationRuntime } from "./integrations/runtime.js";
import { syntheticSource } from "./synthetic-source.js";
import type { StationReadSource } from "./station-board.js";

/** Both credential realms preserve the established movement source and coverage. */
export function stationSource(ctx: IntegrationContext, run: Snapshot | undefined, connected: ReturnType<IntegrationRuntime["stationSource"]> | undefined, time: number, servicing: StationReadSource["servicing"] = { gate: false, lobby: false }): StationReadSource {
  const projection = run ? syntheticSource(run, ctx, true) : connected!;
  const stations = run ? run.state.stations.filter(station => ctx.stations.includes("*") || ctx.stations.includes(station.code)).map(({ code, timeZone }) => ({ code, timeZone })) : connected!.stations;
  const airlines = run ? ctx.airlines.includes("*") ? [...new Set(run.state.flights.map(flight => nativeOperatingCarrier(flight)))] : ctx.airlines : [];
  if (run && !airlines.length && ctx.airlines.includes("*")) airlines.push("LAB");
  const bindings = connected?.bindings ?? (run ? stations.flatMap(station => airlines.map(airline => ({
    capability: "flight.read", airline, station: station.code, connectionId: `synthetic:${run.runId}`, namespace: `synthetic:${run.runId}`,
    mappingVersion: 1, configurationVersion: 1, configurationFingerprint: `synthetic:${run.runId}:1`,
    declaration: { timeZone: station.timeZone ?? undefined, departures: "complete" as const, arrivals: "complete" as const },
    health: { state: "healthy", lastSuccessAt: run.clock.simulationTime, upstreamObservedAt: run.clock.simulationTime },
    freshness: { ageMs: 0, maximumAgeMs: 60000, stale: false }, ready: true, observationReady: true,
    observationCoverage: "complete" as const, ingestionPaused: run.clock.state !== "running",
  }))) : []);
  return {
    records: projection.records, generation: projection.generation, stations,
    clock: run ? { basis: "simulation", time: run.clock.simulationTime, state: run.clock.state === "running" ? "running" : "paused" } : { basis: "service", time: new Date(time).toISOString(), state: "running" },
    ...(run ? { runId: run.runId } : {}), servicing, bindings,
    sourceContext: bindings.map(binding => ({ connectionId: binding.connectionId, namespace: binding.namespace, configurationFingerprint: binding.configurationFingerprint })),
  };
}
