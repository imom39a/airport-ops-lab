import type { Flight, Snapshot } from "@airline/contracts";
import { flightWorkLimit, type RegisteredWorkstation } from "@airline/operational-client";
import { Disclosure, Button, Notice, Panel, StatusBadge } from "@airline/ui";
import { useGateAction } from "./use-gate-action";
import styles from "./Gate.module.css";

export function Closeout({ snapshot, flight, workstation, canOperate, select, readOnlyOperator = false }: { snapshot: Snapshot; flight: Flight; workstation: RegisteredWorkstation | null; canOperate: boolean; readOnlyOperator?: boolean; select: (legId: string) => void }) {
  const action = useGateAction(snapshot.runId, flight.id);
  const state = snapshot.state, legs = state.passengerLegs.filter(leg => leg.flightLegId === flight.id);
  const pending = legs.filter(leg => leg.accepted && !leg.boarded), bags = state.bags.filter(bag => !bag.loaded && legs.some(leg => leg.id === bag.passengerLegId));
  const reader = state.devices.find(row => row.id === workstation?.readerId);
  const readiness = state.readiness.find(row => row.workstationId === workstation?.workstationId && row.flightLegId === flight.id && row.gate === flight.gate && row.aircraftId === flight.aircraftId && row.readerId === reader?.id && row.readerBindingRevision === reader?.bindingRevision);
  const physical = flightWorkLimit(flight), closes = Date.parse(flight.estimatedDeparture) - 5 * 60_000;
  const problem = physical ?? (flight.mode === "boarding" ? "Stop boarding before closeout."
    : Date.parse(snapshot.clock.simulationTime) < closes ? "Closeout is available after the boarding window closes."
    : pending.length || bags.length ? "Review the outstanding travellers and bag loading observations below."
    : !flight.readiness.crewReady ? "Crew readiness is not confirmed."
    : reader?.flightLegId !== flight.id || reader?.gate !== flight.gate || !readiness?.gatePrepared || !readiness.aircraftAcknowledged || !readiness.readerAcknowledged ? "Confirm the current reader binding and Gate readiness before closeout." : null);
  const original = action.flightRecords.filter(row => row.envelope.command === "closeoutFlight").at(-1);
  const unresolved = original && original.state !== "terminal";
  const disabled = !canOperate || action.busy || !!action.pending || !reader || !!problem || flight.mode === "closed";
  function name(legId: string) {
    const leg = legs.find(row => row.id === legId), person = state.passengers.find(row => row.id === leg?.passengerId);
    return person ? `${person.givenName} ${person.familyName}` : "Unavailable traveller";
  }
  return <Panel title="Departure reconciliation" actions={<StatusBadge tone={flight.mode === "closed" ? "success" : "neutral"}>{flight.mode === "closed" ? "Completed" : "Review before closeout"}</StatusBadge>}>
    <div className={styles.facts}><span>{pending.length} accepted travellers not boarded</span><span>{bags.length} accepted bags not loaded</span></div>
    {pending.length > 0 && <Disclosure summary={<>Review outstanding accepted travellers</>}><div className={styles.blockers}>{pending.map(leg => <Button variant="secondary" key={leg.id} onClick={() => select(leg.id)}>{name(leg.id)} · {leg.seat ?? "Unassigned"}</Button>)}</div></Disclosure>}
    {bags.length > 0 && <Disclosure summary={<>Review bags awaiting loading observation</>}><div className={styles.blockers}>{bags.map(bag => <Button variant="secondary" key={bag.id} onClick={() => select(bag.passengerLegId)}>Tag {bag.licensePlate} · {name(bag.passengerLegId)}</Button>)}</div></Disclosure>}
    {problem && flight.mode !== "closed" && <Notice title="Closeout prerequisite">{problem}</Notice>}
    <div className={styles.actions}>{!readOnlyOperator && <Button disabled={disabled} loading={action.busy} onClick={() => { if (reader) void action.submit("closeoutFlight", { flightLegId: flight.id, readerId: reader.id }, { flightRevision: flight.revision }); }}>Close out flight</Button>}<p>Stop boarding, wait until closeout time, and reconcile all accepted travellers and bags.</p></div>
    {original && <div role="status" aria-label="Gate closeout result" className={styles.result}><strong>{unresolved ? "Closeout result not confirmed" : (original.receipt?.outcome.status ?? original.outcome?.status) === "committed" ? "Completed" : "Review required"}</strong><p>{unresolved ? "Resolve the exact original request before another Gate action." : original.message}</p>{unresolved && <Button variant="secondary" disabled={action.busy} onClick={() => void action.resolve(original)}>Resolve original closeout request</Button>}<small className={styles.secondary}>Original {original.envelope.operationId}</small></div>}
    {action.pending && action.pending !== original && <Notice tone="warning" title="Original request unresolved">Resolve the exact original before another action in this run.<Button variant="secondary" disabled={action.busy} onClick={() => void action.resolve(action.pending!)}>Resolve original Gate request</Button></Notice>}
    {action.error && <Notice tone="warning" title="Closeout request requires review">{action.error}</Notice>}
  </Panel>;
}
