import { useRef, useSyncExternalStore, type ReactNode } from "react";
import type { Flight, PassengerLeg, Readiness, Snapshot } from "@airline/contracts";
import { flightWorkLimit, type RegisteredWorkstation } from "@airline/operational-client";
import { Disclosure, Button, Checkbox, FormField, Input, Label, Notice, Panel, StatusBadge } from "@airline/ui";
import { useGateAction } from "./use-gate-action";
import type { GateIntent } from "./intent";
import { ScanResults } from "./ScanResults";
import styles from "./Gate.module.css";

type ReadinessTask = keyof Pick<Readiness, "gatePrepared" | "aircraftAcknowledged" | "readerAcknowledged">;
export function Boarding({ snapshot, flight, workstation, canOperate, intent, activeLeg, readerUnresolved, renderReader, readOnlyOperator = false }: { snapshot: Snapshot; flight: Flight; workstation: RegisteredWorkstation | null; canOperate: boolean; readOnlyOperator?: boolean; intent: GateIntent; activeLeg?: PassengerLeg; readerUnresolved: boolean; renderReader?: (input: ReactNode) => ReactNode }) {
  const action = useGateAction(snapshot.runId, flight.id), draft = useSyncExternalStore(intent.subscribe, intent.snapshot);
  const { token } = draft, input = useRef<HTMLInputElement>(null);
  const reader = snapshot.state.devices.find(row => row.id === workstation?.readerId);
  const bound = reader?.flightLegId === flight.id && reader.gate === flight.gate;
  const readiness = snapshot.state.readiness.find(row => row.workstationId === workstation?.workstationId && row.flightLegId === flight.id && row.gate === flight.gate && row.aircraftId === flight.aircraftId && row.readerId === reader?.id && row.readerBindingRevision === reader?.bindingRevision);
  const checks: [ReadinessTask, string][] = [["gatePrepared", "Gate prepared"], ["aircraftAcknowledged", `Aircraft ${flight.aircraftId} acknowledged`], ["readerAcknowledged", `Reader at ${flight.gate} acknowledged`]];
  const count = checks.filter(([task]) => readiness?.[task]).length;
  const now = Date.parse(snapshot.clock.simulationTime), opens = Date.parse(flight.estimatedDeparture) - 30 * 60_000, closes = Date.parse(flight.estimatedDeparture) - 5 * 60_000;
  const physical = flightWorkLimit(flight);
  const problem = physical ?? (flight.mode === "closed" ? "This flight is closed." : !bound ? `Bind this desk's reader to ${flight.gate}.` : now < opens ? "Boarding has not opened. Advance simulation time from Lab controls." : now >= closes ? "The boarding window has closed. Review departure closeout." : !flight.readiness.crewReady ? "Crew readiness is not confirmed." : count !== 3 ? "Complete the current gate, aircraft and reader acknowledgements before starting boarding." : null);
  const disabled = !canOperate || !reader || action.busy || !!action.pending || !!physical;
  const lastScan = action.flightRecords.filter(row => row.envelope.command === "boardPassenger").at(-1);
  const activeDocument = snapshot.state.boardingDocuments.find(row => row.id === activeLeg?.boardingDocumentId);
  const activePerson = snapshot.state.passengers.find(row => row.id === activeLeg?.passengerId);
  const wrongDocument = snapshot.state.boardingDocuments.find(row => snapshot.state.passengerLegs.find(leg => leg.id === row.passengerLegId)?.flightLegId !== flight.id);
  const lastAction = action.flightRecords.filter(row => row.envelope.command !== "boardPassenger").at(-1);
  async function scan() {
    if (disabled || readerUnresolved || !token.trim() || !reader) return;
    const submitted = token.trim(), revision = draft.tokenRevision;
    const document = snapshot.state.boardingDocuments.find(row => row.token === submitted) ?? snapshot.state.boardingDocuments.find(row => row.id === submitted.split(":").at(-2));
    const leg = snapshot.state.passengerLegs.find(row => row.id === document?.passengerLegId);
    const receipt = await action.submit("boardPassenger", { flightLegId: flight.id, readerId: reader.id, token: submitted }, { passengerLegRevision: leg?.revision ?? 1, documentRevision: document?.revision ?? 1, readerBindingRevision: reader.bindingRevision ?? 1 });
    if (receipt?.outcome.status === "committed") intent.consumeToken(submitted, revision);
    input.current?.focus();
  }
  function loadToken(value: string) { intent.editToken(value); input.current?.focus(); }
  const readinessControls = <fieldset className={styles.checks}><legend>Gate readiness · {count} of 3 acknowledged</legend>{checks.map(([task, label]) => {
    const id = `${flight.id}-${task}`;
    return <div className={styles.check} key={task}><Checkbox id={id} checked={!!readiness?.[task]} disabled={disabled || !bound || !!readiness?.[task]} onCheckedChange={checked => { if (checked === true && reader) void action.submit("acknowledgeReadiness", { flightLegId: flight.id, readerId: reader.id, task }, { flightRevision: flight.revision, readerBindingRevision: reader.bindingRevision ?? 1 }); }} /><Label htmlFor={id}>{label}</Label></div>;
  })}<p>Crew {flight.readiness.crewReady ? "ready" : "not ready"}</p></fieldset>;
  const showReadiness = count !== 3 || flight.mode !== "boarding";
  async function startBoarding() {
    if (!reader) return;
    const receipt = await action.submit("startBoarding", { flightLegId: flight.id, readerId: reader.id }, { flightRevision: flight.revision });
    if (receipt?.outcome.status === "committed") input.current?.focus();
  }
  const scanInput = <form className={styles.scanner} onSubmit={event => { event.preventDefault(); void scan(); }}><FormField id="gate-sim-token" label="Scan virtual boarding token">{props => <Input {...props} ref={input} value={token} placeholder="Waiting for virtual token…" onChange={event => intent.editToken(event.currentTarget.value)} autoComplete="off" spellCheck={false} />}</FormField><Button type="submit" disabled={disabled || readerUnresolved || !token.trim()} loading={action.busy}>Board</Button></form>;
  const scanControls = <>{scanInput}<ScanResults records={action.flightRecords} snapshot={snapshot} flightId={flight.id} busy={action.busy} resolve={record => void action.resolve(record)} /></>;
  return <Panel title="Boarding control" className={styles.boardingPanel} actions={readOnlyOperator ? undefined : <div className={styles.actions}>
    {!bound && <Button disabled={disabled} onClick={() => { if (reader) void action.submit("bindReader", { flightLegId: flight.id, readerId: reader.id }, { flightRevision: flight.revision, readerBindingRevision: reader.bindingRevision ?? 1 }); }}>Bind reader to {flight.gate}</Button>}
    {flight.mode !== "boarding" && <Button disabled={disabled || !!problem} onClick={() => void startBoarding()}>Start boarding</Button>}
    <Button variant="secondary" disabled={disabled || flight.mode !== "boarding"} onClick={() => void action.submit("pauseBoarding", { flightLegId: flight.id }, { flightRevision: flight.revision })}>Stop boarding</Button>
  </div>}>
    {showReadiness && readinessControls}
    {problem && <Notice title="Boarding prerequisite">{problem}</Notice>}
    {readOnlyOperator ? <Notice title="Read only Gate">Observe this desk’s current readiness and manifest. Boarding actions require an operating role.</Notice> : renderReader ? renderReader(scanControls) : scanControls}
    {readOnlyOperator && <ScanResults records={action.flightRecords} snapshot={snapshot} flightId={flight.id} busy={action.busy} resolve={record => void action.resolve(record)} />}
    {action.pending && action.pending !== lastScan && <Notice tone="warning" title="Original request unresolved">Resolve the exact original before another action in this run.<div className={styles.actions}><Button variant="secondary" disabled={action.busy} onClick={() => void action.resolve(action.pending!)}>Resolve original Gate request</Button></div></Notice>}
    {action.error && <Notice tone="warning" title="Gate request requires review">{action.error}</Notice>}
    <Disclosure aria-label="Boarding setup and token samples" className={styles.support} summary={readOnlyOperator ? "Boarding readiness" : "Boarding setup and token samples"}><div className={styles.supportBody} role="region" aria-label="Boarding supporting details" tabIndex={0}>
      <p><StatusBadge tone={bound ? "success" : "warning"}>{bound ? "Reader bound" : "Reader needs binding"}</StatusBadge></p>
      {!readOnlyOperator && <Button variant="ghost" onClick={() => input.current?.focus()}>Focus scanner</Button>}
      {!showReadiness && readinessControls}
      {!readOnlyOperator && <div className={styles.actions}>{activeDocument && activePerson && <Button variant="secondary" onClick={() => loadToken(activeDocument.token)}>Load {activePerson.givenName} {activePerson.familyName} pass</Button>}{wrongDocument && <Button variant="secondary" onClick={() => loadToken(wrongDocument.token)}>Load wrong-flight sample</Button>}</div>}
      {lastAction && <div role="status" aria-label="Gate action result"><p>{lastAction.message}</p><small className={styles.secondary}>Original {lastAction.envelope.operationId}</small></div>}
    </div></Disclosure>
  </Panel>;
}
