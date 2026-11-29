import type { StationBoardEnvelope, StationMovement } from "@airline/contracts";
import { Button, StatusBadge, Table, DeveloperOnly, useDeveloperMode } from "@airline/ui";
import styles from "./StationBoard.module.css";

export const flightLabel = (row: StationMovement) => row.flight.displayFlight ?? (row.flight.operatingCarrier && row.flight.operatingFlightNumber ? `${row.flight.operatingCarrier}${row.flight.operatingFlightNumber}` : row.reference.externalId);
export function timeLabel(instant: string | null, zone: string | null) {
  if (!instant) return "Unavailable";
  if (!zone) return `${instant} · Local zone unavailable`;
  return new Intl.DateTimeFormat("en-GB", { timeZone: zone, month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "shortOffset" }).format(new Date(instant));
}
/** An agent reads flights. Developer mode keeps the source term. */
const agentGroupNames = { dated: "Scheduled flights", upcoming: "Upcoming flights", overdue: "Flight confirmation overdue", "date-unavailable": "Date not known", "time-unavailable": "Time not known" };
/** A fact the source did not provide. An agent sees a dash. */
function Missing() { return <span className="text-subtle">{useDeveloperMode() ? "Unavailable" : <><span aria-hidden="true">—</span><span className="sr-only">Not available</span></>}</span>; }
const groupNames = { dated: "Scheduled movements", upcoming: "Upcoming movements", overdue: "Movement confirmation overdue", "date-unavailable": "Date unavailable", "time-unavailable": "Upcoming time unavailable" };
function MovementTime({ instant, zone }: { instant: string | null; zone: string | null }) {
  if (!instant) return <Missing />;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone ?? "UTC", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZoneName: "shortOffset" }).formatToParts(new Date(instant));
  const part = (type: string) => parts.find(value => value.type === type)?.value;
  return <time dateTime={instant} className="whitespace-nowrap"><span className="font-medium">{part("hour")}:{part("minute")}</span><span className="mt-1 block whitespace-nowrap text-xs text-subtle">{part("day")} {part("month")} · {part("timeZoneName")}</span>{!zone && <span className="mt-1 block text-xs text-subtle">Local zone unavailable</span>}</time>;
}
function Variance({ row }: { row: StationMovement }) {
  const { varianceMinutes, varianceBasis, status } = row.movement;
  if (status === "canceled" || status === "diverted") return <StatusBadge tone="warning">{status === "canceled" ? "Canceled" : "Diverted"}</StatusBadge>;
  if (varianceMinutes === null) return <Missing />;
  return <div><span className={varianceMinutes > 0 ? "text-warning" : "text-subtle"}>{varianceMinutes === 0 ? "No variance" : `${Math.abs(varianceMinutes)} min ${varianceMinutes > 0 ? "late" : "early"}`}</span><p className="mt-1 text-xs text-subtle">{varianceBasis === "actual" ? "Actual" : "Estimated"}</p></div>;
}
export function Movements({ view, open, disabled }: { view: StationBoardEnvelope; open: (row: StationMovement, trigger: HTMLButtonElement) => void; disabled: boolean }) {
  const developer = useDeveloperMode();
  const directions = view.query.direction === "both" ? ["departures", "arrivals"] as const : [view.query.direction];
  return <div className={styles.boards}>{directions.map(direction => {
    const rows = view.rows.filter(row => row.direction === direction), title = direction === "departures" ? "Departures" : "Arrivals";
    return <section key={direction} className={styles.board}><div className="flex items-center justify-between gap-3 px-3 py-2"><h2 className="text-sm font-semibold">{title}</h2><span className="text-xs text-subtle">{rows.length} loaded</span></div><Table caption={title} regionLabel={`${title} table scroll`} regionClassName={styles.movementRegion} className={styles.table} aria-label={title}><thead><tr><th scope="col">Flight / route</th><th scope="col">Gate</th><th scope="col">Scheduled<br /><span className="text-xs">Gate time</span></th><th scope="col">Estimated<br /><span className="text-xs">Gate time</span></th><th scope="col">Actual<br /><span className="text-xs">Gate time</span></th><th scope="col">Variance</th></tr></thead><tbody>{rows.length ? rows.flatMap((row, index) => [
      ...(index === 0 || rows[index - 1]!.group !== row.group ? [<tr key={`${row.group}-group`}><td colSpan={6} className={styles.group}>{(developer ? groupNames : agentGroupNames)[row.group]}</td></tr>] : []),
      <tr key={`${row.reference.namespace}:${row.reference.recordId}:${direction}`}><td><Button variant="ghost" className={`min-h-0 rounded-none px-0 py-0 text-accent ${styles.flight}`} disabled={disabled} onClick={event => open(row, event.currentTarget)}>{flightLabel(row)}</Button><p className="mt-1 whitespace-nowrap text-xs text-subtle">{row.flight.departureStation ?? "Unavailable"} → {row.flight.arrivalStation ?? "Unavailable"}</p><p className="mt-1 text-xs text-subtle">{row.flight.originDate ?? "Origin date unavailable"}</p><DeveloperOnly className="border-0 pl-0"><p className="mt-1 text-xs text-subtle [overflow-wrap:anywhere]">Aircraft ID: {row.flight.aircraftId ?? "Unavailable"}</p></DeveloperOnly></td><td className="font-medium">{row.movement.gate ?? <Missing />}</td><td><MovementTime instant={row.movement.scheduled} zone={view.station.timeZone} /></td><td><MovementTime instant={row.movement.estimated} zone={view.station.timeZone} />{row.movement.effectiveBasis === "scheduled" && view.query.mode === "upcoming" && <p className="mt-1 text-subtle">Scheduled fallback</p>}</td><td><MovementTime instant={row.movement.actual} zone={view.station.timeZone} /></td><td><Variance row={row} /></td></tr>,
    ]) : <tr><td colSpan={6} className="text-subtle">{view.collection.complete ? view.coverage.state === "complete" ? "No matching flights." : "No matching records are currently available from this feed." : developer ? "This page has no movements in this direction. More pages remain." : "No flights in this direction yet. Load more flights."}</td></tr>}</tbody></Table></section>;
  })}</div>;
}
