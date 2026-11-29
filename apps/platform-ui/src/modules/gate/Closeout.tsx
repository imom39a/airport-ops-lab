import type { Flight, Snapshot } from "@airline/contracts";
import { flightWorkLimit, type RegisteredWorkstation } from "@airline/operational-client";
import { Disclosure, Button, Notice, Panel, StatusBadge, DeveloperOnly, useDeveloperMode } from "@airline/ui";
import { useGateAction } from "./use-gate-action";
import { Link } from "react-router";
import styles from "./Gate.module.css";
import { useModuleContext } from "../../platform/module-context";

export function Closeout({ snapshot, flight, workstation, canOperate, select, readOnlyOperator = false }: { snapshot: Snapshot; flight: Flight; workstation: RegisteredWorkstation | null; canOperate: boolean; readOnlyOperator?: boolean; select: (legId: string) => void }) {
  const action = useGateAction(snapshot.runId, flight.id), developer = useDeveloperMode();
  const { workspace } = useModuleContext();
  const labPath = workspace.modules.some(module => module.id === "lab" && module.status === "ready") ? `/workspaces/${encodeURIComponent(workspace.id)}/lab?${new URLSearchParams({ runId: snapshot.runId })}` : null;
  const zone = snapshot.state.stations.find(station => station.code === flight.departureStation)?.timeZone ?? "UTC";
  const clock = (instant: number) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: zone }).format(new Date(instant));
  const state = snapshot.state, legs = state.passengerLegs.filter(leg => leg.flightLegId === flight.id);
  const pending = legs.filter(leg => leg.accepted && !leg.boarded), bags = state.bags.filter(bag => !bag.loaded && legs.some(leg => leg.id === bag.passengerLegId));
  const reader = state.devices.find(row => row.id === workstation?.readerId);
  const readiness = state.readiness.find(row => row.workstationId === workstation?.workstationId && row.flightLegId === flight.id && row.gate === flight.gate && row.aircraftId === flight.aircraftId && row.readerId === reader?.id && row.readerBindingRevision === reader?.bindingRevision);
  const physical = flightWorkLimit(flight), closes = Date.parse(flight.estimatedDeparture) - 5 * 60_000;
  const problem = physical ?? (flight.mode === "boarding" ? (developer || Date.parse(snapshot.clock.simulationTime) >= closes ? "Pause boarding before closeout." : `Pause boarding first. Closeout opens at ${clock(closes)}.`)
    : Date.parse(snapshot.clock.simulationTime) < closes ? (developer ? "Closeout is available after the boarding window closes." : `Closeout opens at ${clock(closes)}.`)
    : pending.length ? (developer ? "Review the outstanding passengers and bags below." : "Every checked-in passenger must board before the flight can close. The passengers not boarded are listed below.")
    : bags.length ? (developer ? "Review the outstanding passengers and bags below." : "Checked bags are still waiting for the ramp to load them. They are listed below.")
    : !flight.readiness.crewReady ? "Crew readiness is not confirmed."
    : reader?.flightLegId !== flight.id || reader?.gate !== flight.gate || !readiness?.gatePrepared || !readiness.aircraftAcknowledged || !readiness.readerAcknowledged ? "Confirm the reader and Gate readiness before closeout." : null);
  const original = action.flightRecords.filter(row => row.envelope.command === "closeoutFlight").at(-1);
  const unresolved = original && original.state !== "terminal";
  const disabled = !canOperate || action.busy || !!action.pending || !reader || !!problem || flight.mode === "closed";
  function name(legId: string) {
    const leg = legs.find(row => row.id === legId), person = state.passengers.find(row => row.id === leg?.passengerId);
    return person ? `${person.givenName} ${person.familyName}` : "Unavailable passenger";
  }
  return <Panel title="Closeout" actions={<StatusBadge tone={flight.mode === "closed" ? "success" : "neutral"}>{flight.mode === "closed" ? developer ? "Completed" : "Flight closed" : "Review before closeout"}</StatusBadge>}>
    <div className={styles.facts}><span>{pending.length} checked-in {pending.length === 1 ? "passenger" : "passengers"} not boarded</span><span>{bags.length} checked {bags.length === 1 ? "bag" : "bags"} not loaded</span></div>
    {problem && flight.mode !== "closed" && <Notice tone="warning" title={developer ? "Closeout prerequisite" : "Before you can close out"} action={developer && labPath && Date.parse(snapshot.clock.simulationTime) < closes ? <Link className={styles.labLink} to={labPath}>Open Lab controls</Link> : undefined}>{problem}</Notice>}
    {pending.length > 0 && <Disclosure summary={<>Passengers not boarded</>}><div className={styles.blockers}>{pending.map(leg => <Button variant="secondary" key={leg.id} onClick={() => select(leg.id)}>{name(leg.id)} · {leg.seat ?? "Unassigned"}</Button>)}</div></Disclosure>}
    {bags.length > 0 && <Disclosure summary={<>Bags not loaded</>}><div className={styles.blockers}>{bags.map(bag => <Button variant="secondary" key={bag.id} onClick={() => select(bag.passengerLegId)}>Tag {bag.licensePlate} · {name(bag.passengerLegId)}</Button>)}</div></Disclosure>}
    <div className={styles.actions}>{!readOnlyOperator && <Button disabled={disabled} loading={action.busy} onClick={() => { if (reader) void action.submit("closeoutFlight", { flightLegId: flight.id, readerId: reader.id }, { flightRevision: flight.revision }); }}>Close out flight</Button>}<p>Pause boarding, wait until closeout opens, and account for every checked-in passenger and bag.</p></div>
    {original && <div role="status" aria-label="Gate closeout result" className={styles.result}><strong>{unresolved ? "Closeout result not confirmed" : (original.receipt?.outcome.status ?? original.outcome?.status) === "committed" ? developer ? "Completed" : "Flight closed" : developer ? "Review required" : "Not closed"}</strong><p>{unresolved ? (developer ? "Resolve the exact original request before another Gate action." : "Check the closeout again before your next action.") : developer ? original.message : (original.receipt?.outcome.status ?? original.outcome?.status) === "committed" ? "Flight closed out." : original.message}</p>{unresolved && <Button variant="secondary" disabled={action.busy} onClick={() => void action.resolve(original)} aria-label={developer ? undefined : "Check again: closeout"}>{developer ? "Resolve original closeout request" : "Check again"}</Button>}<DeveloperOnly inline><small className={styles.secondary}>Original {original.envelope.operationId}</small></DeveloperOnly></div>}
    {action.pending && action.pending !== original && (developer ? <Notice tone="warning" title="Original request unresolved">Resolve the exact original before another action in this run.<Button variant="secondary" disabled={action.busy} onClick={() => void action.resolve(action.pending!)}>Resolve original Gate request</Button></Notice> : <Notice tone="warning" title="Your last request did not confirm" action={<Button variant="secondary" loading={action.busy} aria-label="Check again: last Gate request" onClick={() => void action.resolve(action.pending!)}>Check again</Button>}>Check it again before your next action.</Notice>)}
    {action.error && <Notice tone="warning" title={developer ? "Closeout request requires review" : "That did not go through"}>{action.error}</Notice>}
  </Panel>;
}
