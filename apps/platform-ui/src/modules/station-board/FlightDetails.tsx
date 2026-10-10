import type { StationFlightDetail } from "@airline/contracts";
import { Button } from "@airline/ui";
import { flightLabel, timeLabel } from "./Movements";
import styles from "./StationBoard.module.css";

export function FlightDetails({ detail, zone, busy, open }: { detail: StationFlightDetail; zone: string | null; busy: boolean; open: (task: "lobby" | "gate") => void }) {
  const row = detail.movement;
  const facts = [
    ["Flight", flightLabel(row)], ["Route", `${row.flight.departureStation ?? "Unavailable"} → ${row.flight.arrivalStation ?? "Unavailable"}`],
    ["Origin date", row.flight.originDate], ["Aircraft ID", row.flight.aircraftId], [row.direction === "arrivals" ? "Arrival gate / stand" : "Departure gate", row.movement.gate],
    ["Scheduled gate", timeLabel(row.movement.scheduled, zone)], ["Estimated gate", timeLabel(row.movement.estimated, zone)], ["Actual gate", timeLabel(row.movement.actual, zone)],
    ["Actual takeoff", timeLabel(detail.runway.takeoff, zone)], ["Actual landing", timeLabel(detail.runway.landing, zone)],
    ["Source namespace", row.reference.namespace], ["Exact record", row.reference.recordId], ["External flight identity", row.reference.externalId],
    ["Run", row.reference.runId ?? "Connected source"], ["Mapping version", String(row.source.mappingVersion)], ["Configuration version", String(row.source.configurationVersion)],
    ["Observed at", row.source.observedAt], ["Ingested at", row.source.ingestedAt], ["Source revision", row.source.revision === null ? null : String(row.source.revision)], ["Source ordering", row.source.ordering === "none" ? "Unavailable" : "Per entity"],
  ];
  return <><p className="mb-4 text-xs text-subtle">Read-only movement details. Viewing an arrival does not grant departure or passenger authority.</p><dl>{facts.map(([label, value]) => <div key={label} className={styles.fact}><dt>{label}</dt><dd>{value ?? "Unavailable"}</dd></div>)}</dl>{(row.workflows.lobby || row.workflows.gate) && <div className={styles.actions}>{row.workflows.lobby && <Button onClick={() => open("lobby")} loading={busy}>Open Lobby</Button>}{row.workflows.gate && <Button variant="secondary" onClick={() => open("gate")} disabled={busy}>Open Gate</Button>}</div>}</>;
}
