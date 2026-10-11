import type { EnvironmentHealth as Health } from "@airline/contracts";
import { Button, Notice, Panel, Spinner, StatusBadge } from "@airline/ui";
import styles from "./EnvironmentHealth.module.css";

export function EnvironmentHealth({ health, pending, problem, onRefresh }: {
  health: Health | null; pending: boolean; problem: string | null; onRefresh(): void;
}) {
  const offset = health?.clock.simulationMinusWallMs;
  return <Panel title="Environment health" aria-label="Environment health" actions={<Button variant="secondary" loading={pending} onClick={onRefresh}>Refresh environment health</Button>}>
    {pending && !health && <Spinner label="Reading exact environment health" />}
    {problem && <Notice tone="danger" title="Environment health unavailable">{problem}</Notice>}
    {health && <>
      <p>Execution {health.runId.slice(0, 8)} · Generation {health.bindingGeneration} · Cursor {health.cursor.sequence}</p>
      <p><StatusBadge tone={health.maintenance.active || health.scheduler.faulted ? "warning" : "success"}>{health.maintenance.active ? "Maintenance" : health.scheduler.faulted ? "Scheduler fault" : "Scheduler available"}</StatusBadge> · {health.clock.effectiveState === "running" ? "Running" : "Paused"} · {health.clock.speed}× · Desired {health.clock.desiredState}</p>
      <dl className={styles.facts}>
        <div><dt>Clock basis</dt><dd>Committed simulation time</dd></div>
        <div><dt>Reference time</dt><dd><time dateTime={health.clock.referenceTime}>{health.clock.referenceTime}</time></dd></div>
        <div><dt>Simulation time</dt><dd><time dateTime={health.clock.simulationTime}>{health.clock.simulationTime}</time></dd></div>
        <div><dt>Observed wall time</dt><dd><time dateTime={health.clock.observedWallTime}>{health.clock.observedWallTime}</time></dd></div>
        <div><dt>Wall time offset</dt><dd>{offset === 0 ? "Aligned" : `${Math.abs(offset! / 60_000).toFixed(1)} minutes ${offset! < 0 ? "behind" : "ahead of"} observed wall time`}</dd></div>
        <div><dt>Future estimated departures</dt><dd>{health.observedFlights.futureLegs}</dd></div>
        <div><dt>Latest estimated departure</dt><dd>{health.observedFlights.latestDeparture ?? "No estimated departure in current data"}</dd></div>
        <div><dt>Pending work</dt><dd>{health.work.pending}</dd></div><div><dt>Due work</dt><dd>{health.work.due}</dd></div>
        <div><dt>Blocked work</dt><dd>{health.work.blocked}</dd></div><div><dt>Rejected generated attempts</dt><dd>{health.work.rejected}</dd></div>
      </dl>
      {health.clock.reason && <Notice title="Clock status">{health.clock.reason}</Notice>}
      <Notice title="Rolling generation unavailable">Continuous horizon, generation cursor and last generation success are unavailable for this execution. Estimated departures describe its current timetable.</Notice>
      <p>Health describes this synthetic environment. Process readiness is separate.</p>
    </>}
  </Panel>;
}
