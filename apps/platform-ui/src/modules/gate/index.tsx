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
  const root = useRef<HTMLElement>(null), [width, setWidth] = useState(0);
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
  const readOnly = !!flight && !!flightWorkLimit(flight);
  const canOperate = canOwnReader && frame.connection === "Current" && !readOnly;
  // Delivery catch-up fences new business writes. It does not replace the
  // admitted reader, its unresolved slot or its original recovery authority.
  const paired = useGateReader(runId, flight?.id, workstation?.workstationId, canOwnReader, !readOnly && task === "boarding" && flight?.mode === "boarding" && !manualUnresolved);
  const activeLeg = legs.find(leg => leg.id === selection.activeLegId), activePerson = snapshot?.state.passengers.find(person => person.id === activeLeg?.passengerId);
  return <section ref={root} className={styles.gate}><div className={styles.heading}><div><h1>Gate</h1></div><Button variant="secondary" onClick={() => { runtime.selection.setTask("home"); navigate(`/workspaces/${encodeURIComponent(workspace.id)}/home?${new URLSearchParams({ runId: runId ?? "" })}`); }}>Back to Home</Button></div>
    {problem && <Notice tone="danger" title="Gate unavailable">{problem}</Notice>}
    {frame.phase === "loading" && <Spinner label="Opening Gate context" />}
    {frame.phase === "blocked" && <Notice tone="danger" title="Operating access unavailable">{frame.message ?? "Current run access could not be confirmed."}</Notice>}
    {!runId || snapshot && !flight ? <Notice title="Selected context unavailable">Open an exact dated flight from Home. This address cannot choose another flight or run.</Notice> : null}
    {snapshot?.run.status === "replaced" && <Notice title="Run replaced">Return to Home to join its exact replacement explicitly.</Notice>}
    {snapshot && flight && snapshot.run.status === "active" && <>
      <Panel title="Gate context" className={styles.context}><div className={styles.facts}><span>{flight.displayFlight} · {flight.departureStation} → {flight.arrivalStation} · {flight.departureLocalDate ?? flight.originDate}</span><span>Gate {flight.gate}</span><span>{flight.mode}</span><span>Crew {flight.readiness.crewReady ? "ready" : "not ready"}</span><StatusBadge tone={frame.connection === "Current" ? "success" : "warning"}>{frame.connection}</StatusBadge></div>
      <section aria-label="Gate registration" className={styles.registration}>{frame.context?.runRole === "observer" && <>{operatingDesks.length ? <FormField id="gate-observed-desk" label="Operating Gate desk">{props => <Select {...props} value={workstation?.workstationId ?? ""} options={operatingDesks.map(desk => ({ value: desk.id, label: `${desk.station} Gate desk · ${desk.id.slice(0, 8)}` }))} onValueChange={selectObservedDesk} />}</FormField> : <p>No operating Gate desk is registered for this departure station.</p>}<p>Read only. Observers do not register operating devices.</p></>}<Disclosure summary={<>Gate registration · {reader ? `${reader.id} · ${reader.state}` : frame.context?.runRole === "observer" ? "Read only" : "Confirming owned registration"}</>}><p>Board the exact dated flight in this synthetic operation.</p><div className={styles.facts}><span>{workspace.name} · {workspace.mode}</span><span>{frame.context?.runRole === "observer" ? "Read only" : frame.context?.runRole}</span><span>{snapshot.runId.slice(0, 8)}</span></div>{workstation && reader && <dl className={styles.details}><div><dt>Workstation</dt><dd>{workstation.workstationId}</dd></div><div><dt>Reader</dt><dd>{reader.id} · {reader.state}</dd></div><div><dt>Registered station</dt><dd>{workstation.station}</dd></div><div><dt>Reader binding</dt><dd>{reader.flightLegId ?? "Not bound"} · Gate {reader.gate ?? "not bound"} · Revision {reader.bindingRevision ?? "unavailable"}</dd></div></dl>}</Disclosure></section></Panel>
      {intent && task && <Tabs value={task} onValueChange={value => { if (value === "boarding" || value === "manifest" || value === "closeout") openTask(value); }}>
        <TabsList aria-label="Gate tasks"><TabsTrigger value="boarding">Boarding</TabsTrigger><TabsTrigger value="manifest">Manifest</TabsTrigger><TabsTrigger value="closeout">Closeout</TabsTrigger></TabsList>
        <TabsContent value="boarding"><div className={styles.boardingGrid}><div className={styles.gate}><Boarding snapshot={snapshot} flight={flight} workstation={workstation} canOperate={canOperate} intent={intent} readerUnresolved={!!paired.frame.state?.unresolvedScanId} activeLeg={activeLeg} />{frame.context?.runRole !== "observer" && <ReaderControls reader={paired.reader} frame={paired.frame} flightId={flight.id} active={canOperate && flight.mode === "boarding" && !manualUnresolved} readOnly={readOnly} reconnect={paired.reconnect} />}</div><GateTraveller state={snapshot.state} flight={flight} leg={activeLeg} agent={transport.realm === "named" && activeLeg && activePerson ? <GateAgentEntry key={`${snapshot.runId}:${flight.id}:${activeLeg.id}`} runId={snapshot.runId} flight={flight} leg={activeLeg} displayName={`${activePerson.givenName} ${activePerson.familyName}`} inline={width >= 1044} /> : undefined} /></div></TabsContent>
        <TabsContent value="manifest"><Manifest state={snapshot.state} legs={legs} intent={intent} activeLegId={selection.activeLegId} select={select} /></TabsContent>
        <TabsContent value="closeout"><Closeout snapshot={snapshot} flight={flight} workstation={workstation} canOperate={canOperate} select={select} /></TabsContent>
      </Tabs>}
    </>}
  </section>;
}
