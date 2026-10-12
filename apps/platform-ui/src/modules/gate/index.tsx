import { hasOperatingDeskRole } from "../../runtime";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router";
import { flightWorkLimit } from "@airline/operational-client";
import { Disclosure, Button, FormField, Notice, Panel, Select, Spinner, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import { useGateContext, type GateTask } from "./use-gate-context";
import { Manifest } from "./Manifest";
import { Boarding } from "./Boarding";
import { GateTraveller } from "./GateTraveller";
import { Closeout } from "./Closeout";
import { gateIntent } from "./intent";
import { useGateReader } from "./use-gate-reader";
import { ReaderControls } from "./ReaderControls";
import styles from "./Gate.module.css";
import { GateAgentEntry } from "./GateAgentEntry";
export { gateWorkbenchPresenters } from "./GateAgentViews";
export { useGateAgentHandoff } from "./use-gate-agent-handoff";

export default function Gate() {
  const root = useRef<HTMLElement>(null), [width, setWidth] = useState(0), [pane, setPane] = useState("boarding");
  useEffect(() => { if (!root.current) return; const observer = new ResizeObserver(entries => setWidth(entries[0]?.contentRect.width ?? 0)); observer.observe(root.current); return () => observer.disconnect(); }, []);
  const { runtime, workspace, runId, frame, selection, problem, snapshot, flight, legs, workstation, operatingDesks, selectObservedDesk, task } = useGateContext();
  const navigate = useNavigate(), reader = snapshot?.state.devices.find(device => device.id === workstation?.readerId);
  const intent = useMemo(() => snapshot && flight && snapshot.run.status === "active" ? gateIntent(runtime, snapshot.runId, flight.id) : null, [runtime, snapshot?.runId, snapshot?.run.status, flight?.id]);
  function openTask(target: GateTask) {
    if (snapshot && flight) navigate(`/workspaces/${encodeURIComponent(workspace.id)}/gate/flights/${encodeURIComponent(flight.id)}/${target}?${new URLSearchParams({ runId: snapshot.runId })}`);
  }
  function select(legId: string) { runtime.selection.setParty([], legId); openTask("boarding"); }
  const { originals, transport } = useModuleContext();
  const records = useSyncExternalStore(originals.subscribe, originals.snapshot);
  const manualUnresolved = records.some(row => row.kind === "run-command" && row.workspaceId === workspace.id && row.runId === runId && row.state !== "terminal" && row.envelope.command === "boardPassenger" && row.envelope.payload.readerId === reader?.id);
  const canOwnReader = !!frame.context && hasOperatingDeskRole(frame.context.runRole, transport.realm) && (!("canOperate" in frame.context) || frame.context.canOperate !== false) && frame.workstation?.workstationId === workstation?.workstationId && workstation?.mode === "gate" && (workspace.capabilities === undefined || workspace.capabilities.includes("boarding.board"));
  const readOnlyOperator = !!frame.context && !hasOperatingDeskRole(frame.context.runRole, transport.realm);
  const readOnly = !!flight && !!flightWorkLimit(flight);
  const canOperate = canOwnReader && frame.connection === "Current" && !readOnly;
  // Delivery catch-up fences new business writes. It does not replace the
  // admitted reader, its unresolved slot or its original recovery authority.
  const paired = useGateReader(runId, flight?.id, workstation?.workstationId, canOwnReader, !readOnly && task === "boarding" && flight?.mode === "boarding" && !manualUnresolved);
  const activeLeg = legs.find(leg => leg.id === selection.activeLegId), activePerson = snapshot?.state.passengers.find(person => person.id === activeLeg?.passengerId);
  return <section ref={root} className={styles.console} data-console="gate"><h1 className={styles.taskTitle}>Gate</h1>
    {problem && <Notice tone="danger" title="Gate unavailable">{problem}</Notice>}
    {frame.phase === "loading" && <Spinner label="Opening Gate context" />}
    {frame.phase === "blocked" && <Notice tone="danger" title="Operating access unavailable">{frame.message ?? "Current run access could not be confirmed."}</Notice>}
    {!runId || snapshot && !flight ? <Notice title="Selected context unavailable">Open an exact dated flight from Home. This address cannot choose another flight or run.</Notice> : null}
    {snapshot?.run.status === "replaced" && <Notice title="Run replaced">Return to Home to join its exact replacement explicitly.</Notice>}
    {snapshot && flight && snapshot.run.status === "active" && <>
      <Panel title="Gate context" className={styles.flightBand}><div className={styles.flightIdentity}>
        <div className={styles.route}><span>{flight.displayFlight}</span><strong>{flight.departureStation} <span aria-hidden="true">→</span> {flight.arrivalStation}</strong></div>
        <div className={styles.dateGate}><span>{new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date((flight.departureLocalDate ?? flight.originDate) + "T12:00:00Z"))}</span><strong>Gate {flight.gate}</strong></div>
        <div className={styles.departure}><span>Departs</span><strong>{new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: snapshot.state.stations.find(station => station.code === flight.departureStation)?.timeZone ?? "UTC" }).format(new Date(flight.estimatedDeparture))}</strong></div>
        <span className={styles.flightMode} data-active={flight.mode === "boarding" || undefined}>{flight.mode === "boarding" ? "Boarding in progress" : flight.mode === "paused" ? "Boarding paused" : flight.mode === "closed" ? "Flight closed" : "Preparing boarding"}</span>
        <div className={styles.flightCounts}><div><strong>{legs.filter(leg => leg.boarded).length} / {legs.filter(leg => leg.accepted).length}</strong><span>Boarded / Accepted</span></div><div><strong>{legs.filter(leg => leg.accepted && !leg.boarded).length}</strong><span>Awaiting</span></div><div><strong data-holds={legs.some(leg => leg.hold) || undefined}>{legs.filter(leg => leg.hold).length}</strong><span>Holds</span></div></div>
      </div></Panel>
      {intent && task && <Tabs className={styles.tasks} value={task} onValueChange={value => { if (value === "boarding" || value === "manifest" || value === "closeout") openTask(value); }}>
        <TabsList aria-label="Gate tasks"><TabsTrigger value="boarding">Boarding</TabsTrigger><TabsTrigger value="manifest">Manifest</TabsTrigger><TabsTrigger value="closeout">Closeout</TabsTrigger></TabsList>
        <TabsContent value="boarding" className={styles.taskBody}><div className={styles.paneSwitch} role="group" aria-label="Boarding workspace panes">{[["manifest", "Passenger list"], ["boarding", "Boarding controls"], ["traveller", "Traveller details"]].map(([value, label]) => <Button key={value} variant={pane === value ? "primary" : "secondary"} aria-pressed={pane === value} onClick={() => setPane(value!)}>{label}</Button>)}</div><div className={styles.boardingGrid} data-pane={pane} data-compact={width < 920 || undefined}>
          <div className={styles.manifestPane}><Manifest state={snapshot.state} legs={legs} intent={intent} activeLegId={selection.activeLegId} select={legId => runtime.selection.setParty([], legId)} /></div>
          <div className={styles.boardingPane} role="region" aria-label="Boarding controls" tabIndex={0}><Boarding snapshot={snapshot} flight={flight} workstation={workstation} canOperate={canOperate} readOnlyOperator={readOnlyOperator} intent={intent} readerUnresolved={!!paired.frame.state?.unresolvedScanId} activeLeg={activeLeg} renderReader={frame.context?.runRole !== "observer" ? input => <ReaderControls embedded scanInput={input} reader={paired.reader} frame={paired.frame} flightId={flight.id} active={canOperate && flight.mode === "boarding" && !manualUnresolved} readOnly={readOnly} reconnect={paired.reconnect} /> : undefined} /></div><div className={styles.travellerPane} role="region" aria-label="Selected traveller details" tabIndex={0}><GateTraveller state={snapshot.state} flight={flight} leg={activeLeg} agent={transport.realm === "named" && activeLeg && activePerson ? <GateAgentEntry key={`${snapshot.runId}:${flight.id}:${activeLeg.id}`} runId={snapshot.runId} flight={flight} leg={activeLeg} displayName={`${activePerson.givenName} ${activePerson.familyName}`} inline={width >= 1044} /> : undefined} /></div></div></TabsContent>
        <TabsContent value="manifest" className={styles.manifestTask}><Manifest state={snapshot.state} legs={legs} intent={intent} activeLegId={selection.activeLegId} select={select} /></TabsContent>
        <TabsContent value="closeout" className={styles.scrollTask}><Closeout snapshot={snapshot} flight={flight} workstation={workstation} canOperate={canOperate} readOnlyOperator={readOnlyOperator} select={select} /></TabsContent>
      </Tabs>}
      <footer className={styles.statusFooter}><span>{flight.departureStation} · Gate {flight.gate}</span><div><section aria-label="Gate registration" className={styles.registration}><Disclosure aria-label="Gate registration details" summary={<>Gate registration · {reader ? `Reader ${reader.state}` : frame.context?.runRole === "observer" ? "Read only" : "Confirming owned registration"}</>}>{frame.context?.runRole === "observer" && <>{operatingDesks.length ? <FormField id="gate-observed-desk" label="Operating Gate desk">{props => <Select {...props} value={workstation?.workstationId ?? ""} options={operatingDesks.map(desk => ({ value: desk.id, label: `${desk.station} Gate desk · ${desk.id.slice(0, 8)}` }))} onValueChange={selectObservedDesk} />}</FormField> : <p>No operating Gate desk is registered for this departure station.</p>}<p>Read only. Observers do not register operating devices.</p></>}<p>Board the exact dated flight in this synthetic operation.</p><div className={styles.facts}><span>{workspace.name} · {workspace.mode}</span><span>{frame.context?.runRole === "observer" ? "Read only" : frame.context?.runRole}</span><span>{snapshot.runId.slice(0, 8)}</span></div>{workstation && reader && <dl className={styles.details}><div><dt>Workstation</dt><dd>{workstation.workstationId}</dd></div><div><dt>Reader</dt><dd>{reader.id} · {reader.state}</dd></div><div><dt>Registered station</dt><dd>{workstation.station}</dd></div><div><dt>Reader binding</dt><dd>{reader.flightLegId ?? "Not bound"} · Gate {reader.gate ?? "not bound"} · Revision {reader.bindingRevision ?? "unavailable"}</dd></div></dl>}</Disclosure></section><Button variant="ghost" onClick={() => { runtime.selection.setTask("home"); navigate(`/workspaces/${encodeURIComponent(workspace.id)}/home?${new URLSearchParams({ runId: runId ?? "" })}`); }}>Back to Home</Button><StatusBadge tone={frame.connection === "Current" ? "success" : "warning"}>{frame.connection}</StatusBadge></div></footer>
    </>}
  </section>;
}
