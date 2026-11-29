import { hasOperatingDeskRole } from "../../runtime";
import { roleLabels } from "../../runtime/operating-role";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate, useParams } from "react-router";
import { DeskRedirect } from "../../platform/DeskRedirect";
import { flightWorkLimit } from "@airline/operational-client";
import { Disclosure, Button, FormField, Notice, Select, Spinner, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger, useDeveloperMode } from "@airline/ui";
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
import { RecordBand } from "../../platform/RecordBand";
import { GateTimeline } from "./GateTimeline";
import { countdown, gateTimeline } from "./timeline";
import { Activity } from "../../runtime/Activity";
export { gateWorkbenchPresenters } from "./GateAgentViews";
export { useGateAgentHandoff } from "./use-gate-agent-handoff";

const noSubscription = () => () => {};

export default function Gate() {
  const root = useRef<HTMLElement>(null), [width, setWidth] = useState(0), [pane, setPane] = useState("boarding"), [othersChanged, setOthersChanged] = useState(false);
  useEffect(() => { if (!root.current) return; const observer = new ResizeObserver(entries => setWidth(entries[0]?.contentRect.width ?? 0)); observer.observe(root.current); return () => observer.disconnect(); }, []);
  const { runtime, workspace, runId, frame, selection, problem, snapshot, flight, legs, workstation, operatingDesks, selectObservedDesk, task } = useGateContext();
  const developer = useDeveloperMode(), bare = !useParams()["*"];
  const navigate = useNavigate(), reader = snapshot?.state.devices.find(device => device.id === workstation?.readerId);
  const intent = useMemo(() => snapshot && flight && snapshot.run.status === "active" ? gateIntent(runtime, snapshot.runId, flight.id) : null, [runtime, snapshot?.runId, snapshot?.run.status, flight?.id]);
  const category = useSyncExternalStore(intent?.subscribe ?? noSubscription, () => intent?.snapshot().category ?? "all");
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
  const searchPath = `/workspaces/${encodeURIComponent(workspace.id)}/home${runId ? `?${new URLSearchParams({ runId })}` : ""}`;
  const goSearch = () => { runtime.selection.setTask("home"); navigate(searchPath); };
  // Gate with no flight open is the Gate landing. It is never a dead end.
  if (bare && workspace.modules.some(module => module.id === "home" && module.status === "ready")) return <DeskRedirect desk="gate" to={searchPath} />;
  const lobbyReady = workspace.modules.some(module => module.id === "passenger-desk" && module.status === "ready");
  const openLobby = snapshot && flight && activeLeg && lobbyReady ? () => navigate(`/workspaces/${encodeURIComponent(workspace.id)}/passenger-desk/flights/${encodeURIComponent(flight.id)}/overview?${new URLSearchParams({ runId: snapshot.runId, passengerLegId: activeLeg.id })}`) : undefined;
  // One reader state for the whole screen. The paired reader and this desk's reader agree here.
  const readerState = !reader ? (frame.context?.runRole === "observer" ? "Read only" : "No reader") : reader.state !== "online" ? "Reader offline" : reader.flightLegId !== flight?.id || reader.gate !== flight?.gate ? "Reader not at this gate" : flight?.mode === "boarding" ? "Reader ready" : "Reader standing by";
  const readerOk = readerState === "Reader ready" || readerState === "Reader standing by";
  const zone = snapshot?.state.stations.find(station => station.code === flight?.departureStation)?.timeZone ?? "UTC";
  const clock = (instant: number) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: zone }).format(new Date(instant));
  const stationName = (code: string) => snapshot?.state.stations.find(station => station.code === code)?.name;
  const now = snapshot ? Date.parse(snapshot.clock.simulationTime) : 0, toBoard = legs.filter(leg => leg.accepted && !leg.boarded).length;
  // Readiness belongs to this desk, reader binding, gate and aircraft. A change to any of them starts it again.
  const readiness = snapshot?.state.readiness.find(row => row.workstationId === workstation?.workstationId && row.flightLegId === flight?.id && row.gate === flight?.gate && row.aircraftId === flight?.aircraftId && row.readerId === reader?.id && row.readerBindingRevision === reader?.bindingRevision);
  const timeline = gateTimeline({ now, departure: flight ? Date.parse(flight.estimatedDeparture) : 0, mode: flight?.mode ?? "preparation", readerBound: !!reader && reader.flightLegId === flight?.id && reader.gate === flight?.gate, acknowledged: [readiness?.gatePrepared, readiness?.aircraftAcknowledged, readiness?.readerAcknowledged].filter(Boolean).length, crewReady: !!flight?.readiness.crewReady, toBoard, bagsNotLoaded: snapshot?.state.bags.filter(bag => bag.accepted && !bag.loaded && legs.some(leg => leg.id === bag.passengerLegId)).length ?? 0, clock });
  // Passengers, Not boarded and Holds are views of one list. The scan panel and passenger details stay beside each.
  const view = task !== "boarding" ? task : category === "remaining" ? "not-boarded" : category === "hold" ? "holds" : "boarding";
  return <section ref={root} className={styles.console} data-console="gate" data-view={developer ? "developer" : "agent"}><h1 className={styles.taskTitle}>Gate</h1>
    {problem && <Notice tone="danger" title="Gate unavailable">{problem}</Notice>}
    {frame.phase === "loading" && <Spinner label="Opening this flight" />}
    {frame.phase === "blocked" && <Notice tone="danger" title="Operating access unavailable">{frame.message ?? (developer ? "Current run access could not be confirmed." : "Your access to this operation could not be confirmed.")}</Notice>}
    {!runId || snapshot && !flight ? <Notice title="This flight is not open" action={<Button variant="secondary" onClick={goSearch}>Back to departures</Button>}>Return to departures and open the flight again.</Notice> : null}
    {snapshot?.run.status === "replaced" && <Notice title={developer ? "Run replaced" : "This operation was replaced"} action={<Button variant="secondary" onClick={goSearch}>Back to departures</Button>}>{developer ? "Return to departures to join its exact replacement explicitly." : "Return to departures to continue in the current operation."}</Notice>}
    {snapshot && flight && snapshot.run.status === "active" && <>
      <RecordBand label="Gate context" className={styles.bandCap} identity={{ caption: "Flight", value: flight.displayFlight }}
        route={{ from: flight.departureStation, fromName: stationName(flight.departureStation), to: flight.arrivalStation, toName: stationName(flight.arrivalStation) }}
        when={{ date: new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date((flight.departureLocalDate ?? flight.originDate) + "T12:00:00Z")), departs: clock(Date.parse(flight.estimatedDeparture)), gate: flight.gate }}
        state={{ caption: "Boarding", label: flight.mode === "boarding" ? "Boarding in progress" : flight.mode === "paused" ? "Boarding paused" : flight.mode === "closed" ? "Flight closed" : "Preparing boarding", tone: flight.mode === "boarding" ? "active" : "neutral" }}
        task={timeline.current ? { caption: "Next task", value: timeline.current.label } : null}
        countdown={timeline.next ? { caption: timeline.next.label, value: countdown(now, timeline.next.at) } : null}
        counts={[{ value: `${legs.filter(leg => leg.boarded).length} / ${legs.filter(leg => leg.accepted).length}`, label: "Boarded / Checked in", changed: othersChanged }, { value: String(toBoard), label: "To board", changed: othersChanged }, { value: String(legs.filter(leg => leg.hold).length), label: "Holds", alert: legs.some(leg => leg.hold) }]}
        alerts={<span className={styles.readerChip} data-ok={readerOk || undefined} role="status" aria-label="Reader state">{readerState}</span>}>
        {timeline.current && <p className={styles.nextTaskDetail}><strong>{timeline.current.label}.</strong> {timeline.current.detail}</p>}{timeline.current && (timeline.current.id === "reconcile" || timeline.current.id === "closeout") && task !== "closeout" && <Button onClick={() => openTask("closeout")}>Open Closeout</Button>}
        <GateTimeline timeline={timeline} openTask={target => { if (target === "reconcile" || target === "closeout") openTask("closeout"); }} />
        <Activity runId={snapshot.runId} flightId={flight.id} sequence={frame.view?.appliedSequence ?? 0} zone={zone} moduleId="gate" onOthers={setOthersChanged} />
      </RecordBand>
      {intent && task && <Tabs className={styles.tasks} value={view ?? "boarding"} onValueChange={value => {
        if (value === "manifest" || value === "closeout") { openTask(value); return; }
        if (value !== "boarding" && value !== "not-boarded" && value !== "holds") return;
        // Returning from another task keeps the list as the agent left it. Choosing a view changes it.
        if (value !== "boarding" || task === "boarding") intent.update({ category: value === "not-boarded" ? "remaining" : value === "holds" ? "hold" : "all" });
        if (task !== "boarding") openTask("boarding");
      }}>
        <TabsList aria-label="Gate tasks"><TabsTrigger value="boarding">Passengers</TabsTrigger><TabsTrigger value="not-boarded">Not boarded<span className={styles.tabCount} aria-hidden="true">{toBoard}</span></TabsTrigger><TabsTrigger value="holds">Holds<span className={styles.tabCount} aria-hidden="true">{legs.filter(leg => leg.hold).length}</span></TabsTrigger>{developer && <TabsTrigger value="manifest">Passenger list</TabsTrigger>}{(developer || task === "closeout") && <TabsTrigger value="closeout">Closeout</TabsTrigger>}</TabsList>
        {task === "boarding" && <div role="tabpanel" data-state="active" aria-label={view === "not-boarded" ? "Not boarded" : view === "holds" ? "Holds" : "Passengers"} className={styles.taskBody}><div className={styles.paneSwitch} role="group" aria-label="Boarding workspace panes">{[["manifest", "Passenger list"], ["boarding", "Boarding controls"], ["traveller", "Passenger details"]].map(([value, label]) => <Button key={value} variant={pane === value ? "primary" : "secondary"} aria-pressed={pane === value} onClick={() => setPane(value!)}>{label}</Button>)}</div><div className={styles.boardingGrid} data-pane={pane} data-compact={width < 920 || undefined}>
          <div className={styles.manifestPane}><Manifest state={snapshot.state} legs={legs} intent={intent} activeLegId={selection.activeLegId} select={legId => runtime.selection.setParty([], legId)} /></div>
          <div className={styles.boardingPane} role="region" aria-label="Boarding controls" tabIndex={0}><Boarding snapshot={snapshot} flight={flight} workstation={workstation} canOperate={canOperate} readOnlyOperator={readOnlyOperator} intent={intent} readerUnresolved={!!paired.frame.state?.unresolvedScanId} activeLeg={activeLeg} renderReader={frame.context?.runRole !== "observer" ? input => <ReaderControls embedded scanInput={input} reader={paired.reader} frame={paired.frame} flightId={flight.id} active={canOperate && flight.mode === "boarding" && !manualUnresolved} readOnly={readOnly} reconnect={paired.reconnect} /> : undefined} /></div><div className={styles.travellerPane} role="region" aria-label="Selected passenger details" tabIndex={0}><GateTraveller state={snapshot.state} flight={flight} leg={activeLeg} openLobby={openLobby} agent={transport.realm === "named" && activeLeg && activePerson ? <GateAgentEntry key={`${snapshot.runId}:${flight.id}:${activeLeg.id}`} runId={snapshot.runId} flight={flight} leg={activeLeg} displayName={`${activePerson.givenName} ${activePerson.familyName}`} inline={width >= 1044} /> : undefined} /></div></div></div>}
        <TabsContent value="manifest" className={styles.manifestTask}><Manifest state={snapshot.state} legs={legs} intent={intent} activeLegId={selection.activeLegId} select={select} /></TabsContent>
        <TabsContent value="closeout" className={styles.scrollTask}><Closeout snapshot={snapshot} flight={flight} workstation={workstation} canOperate={canOperate} readOnlyOperator={readOnlyOperator} select={select} /></TabsContent>
      </Tabs>}
      <footer className={styles.statusFooter}><span>{flight.departureStation} · Gate {flight.gate}</span><div>{frame.context?.runRole === "observer" && !developer && <span>Read only</span>}{frame.context?.runRole === "observer" && !developer && operatingDesks.length > 1 && <div className={styles.observedDesk}><FormField id="gate-observed-desk-agent" label="Operating Gate desk">{props => <Select {...props} value={workstation?.workstationId ?? ""} options={operatingDesks.map(desk => ({ value: desk.id, label: `${desk.station} Gate desk ${operatingDesks.indexOf(desk) + 1}` }))} onValueChange={selectObservedDesk} />}</FormField></div>}{developer && <section aria-label="Gate registration" className={styles.registration}><Disclosure aria-label="Gate registration details" summary={<>Gate registration · {reader ? `Reader ${reader.state}` : frame.context?.runRole === "observer" ? "Read only" : "Confirming owned registration"}</>}>{frame.context?.runRole === "observer" && <>{operatingDesks.length ? <FormField id="gate-observed-desk" label="Operating Gate desk">{props => <Select {...props} value={workstation?.workstationId ?? ""} options={operatingDesks.map(desk => ({ value: desk.id, label: `${desk.station} Gate desk · ${desk.id.slice(0, 8)}` }))} onValueChange={selectObservedDesk} />}</FormField> : <p>No operating Gate desk is registered for this departure station.</p>}<p>Read only. Observers do not register operating devices.</p></>}<p>Board the exact dated flight in this synthetic operation.</p><div className={styles.facts}><span>{workspace.name} · {workspace.mode}</span><span>{frame.context?.runRole === "observer" ? "Read only" : frame.context ? roleLabels[frame.context.runRole] : ""}</span><span>{snapshot.runId.slice(0, 8)}</span></div>{workstation && reader && <dl className={styles.details}><div><dt>Workstation</dt><dd>{workstation.workstationId}</dd></div><div><dt>Reader</dt><dd>{reader.id} · {reader.state}</dd></div><div><dt>Registered station</dt><dd>{workstation.station}</dd></div><div><dt>Reader binding</dt><dd>{reader.flightLegId ?? "Not bound"} · Gate {reader.gate ?? "not bound"} · Revision {reader.bindingRevision ?? "unavailable"}</dd></div></dl>}</Disclosure></section>}{workspace.mode === "connected" && workspace.modules.some(module => module.id === "sources" && module.status === "ready") && <Button variant="ghost" onClick={() => navigate(`/workspaces/${encodeURIComponent(workspace.id)}/sources/requests`)}>Request gate change</Button>}<Button variant="ghost" onClick={goSearch}>Back to departures</Button>{(developer || frame.connection !== "Current") && <StatusBadge tone={frame.connection === "Current" ? "success" : "warning"}>{developer ? frame.connection : "Reconnecting"}</StatusBadge>}</div></footer>
    </>}
  </section>;
}
