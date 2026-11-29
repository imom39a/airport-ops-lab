import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { Flight, OperationalState, Reservation } from "@airline/contracts";
import { Button, Notice, Spinner, StatusBadge, Table, useDeveloperMode } from "@airline/ui";
import { agentVisible, historyAction, historyActor, historyResult } from "./history-wording";
import { useModuleContext } from "../../platform/module-context";
import { passengerHistory, type PassengerHistory } from "./passenger-history";
import styles from "./PassengerDesk.module.css";

export function History({ state, reservation, flight, sequence }: { state: OperationalState; reservation: Reservation; flight: Flight; sequence: number }) {
  const { runtime, transport, actorId } = useModuleContext(), developer = useDeveloperMode();
  const controller = useMemo(() => passengerHistory(runtime, transport, state.runId, reservation.id, flight.id), [runtime, transport, state.runId, reservation.id, flight.id]);
  const history = useSyncExternalStore(controller.subscribe, controller.snapshot), session = useRef<ReturnType<PassengerHistory["open"]> | null>(null), region = useRef<HTMLDivElement>(null);
  const zone = state.stations.find(row => row.code === flight.departureStation)?.timeZone;
  const time = useMemo(() => zone ? new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : null, [zone]);
  useEffect(() => {
    const owned = controller.open(); session.current = owned;
    return () => { if (session.current === owned) session.current = null; owned.close(); };
  }, [controller]);
  useEffect(() => { void session.current?.refresh(); }, [controller, sequence]);
  useLayoutEffect(() => { if (region.current) { region.current.scrollTop = history.scroll.top; region.current.scrollLeft = history.scroll.left; } }, [controller, history.page.entries.length]);

  return <section className={styles.history} aria-label="Reservation history"><div className={styles.taskHeading}><h3>History · {reservation.locator}</h3><small>{flight.displayFlight} · {zone ? `Times in ${zone}` : "Times in UTC"}</small></div>
    <div className={styles.actions}><Button variant="secondary" disabled={history.latestLoading} onClick={() => void session.current?.refresh()}>Refresh History</Button>{history.latestLoading && <Spinner label="Reading latest History" />}</div>
    {history.latestError && <Notice tone="warning" title="History could not be refreshed">{history.latestError}</Notice>}
    {history.loaded && history.page.entries.length === 0 && <Notice title="No reservation History">{developer ? "No operational records exist for this exact reservation and dated flight." : "Nothing has happened on this reservation yet."}</Notice>}
    {!developer && history.page.entries.length > 0 && !history.page.entries.some(agentVisible) && <Notice title="No reservation History">Nothing has happened on this reservation yet.</Notice>}
    {!developer && history.page.entries.some(agentVisible) && <Table caption="Reservation history" regionRef={region} regionClassName={styles.historyRegion} className={styles.plainHistory} onRegionScroll={event => controller.scroll(event.currentTarget.scrollTop, event.currentTarget.scrollLeft)}><thead><tr><th scope="col">Time</th><th scope="col">What happened</th><th scope="col">By</th><th scope="col">Result</th></tr></thead><tbody>{history.page.entries.filter(agentVisible).map(entry => { const result = historyResult(entry); return <tr key={entry.sequence}>
      <td><time dateTime={entry.simulationTime}>{time ? time.format(new Date(entry.simulationTime)) : entry.simulationTime}</time></td>
      <td>{historyAction(entry)}</td>
      <td>{historyActor(entry, actorId)}</td>
      <td><StatusBadge tone={result.tone}>{result.label}</StatusBadge>{result.detail && <p>{result.detail}</p>}</td>
    </tr>; })}</tbody></Table>}
    {developer && history.page.entries.length > 0 && <Table caption="Reservation history records" regionRef={region} regionClassName={styles.historyRegion} className={styles.historyTable} onRegionScroll={event => controller.scroll(event.currentTarget.scrollTop, event.currentTarget.scrollLeft)}><thead><tr><th scope="col">Time</th><th scope="col">Action and actor</th><th scope="col">Outcome and facts</th><th scope="col">Original operation</th></tr></thead><tbody>{history.page.entries.map(entry => <tr key={entry.sequence}>
      <td><time dateTime={entry.simulationTime}>{time ? time.format(new Date(entry.simulationTime)) : entry.simulationTime}</time><small>Simulation</small><small>Recorded {entry.wallTime}</small></td>
      <td><strong>{entry.command}</strong><small>{entry.actorKind} · {entry.actorId}</small><small>Workstation {entry.workstationId}</small></td>
      <td><StatusBadge tone={entry.outcome.status === "committed" ? "success" : entry.outcome.status === "rejected" ? "warning" : "neutral"}>{entry.outcome.status}</StatusBadge><p>{entry.outcome.message}</p><dl className={styles.historyFacts}>{entry.facts.map((fact, index) => <div key={`${fact.label}-${index}`}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}</dl></td>
      <td>{entry.operationId}</td>
    </tr>)}</tbody></Table>}
    <div className={styles.actions}><Button variant="secondary" disabled={!history.loaded || history.page.nextBefore === undefined || history.olderLoading} loading={history.olderLoading} onClick={() => void session.current?.older()}>Load older</Button>{history.loaded && history.page.nextBefore === undefined && history.page.entries.length > 0 && <p>{developer ? "All retained records loaded." : "This is the full history."}</p>}</div>
    {history.olderError && <Notice tone="warning" title="Older History could not be read">{history.olderError}</Notice>}
  </section>;
}
