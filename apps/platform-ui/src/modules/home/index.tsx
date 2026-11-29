import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import type { Flight, Reservation, Snapshot } from "@airline/contracts";
import { Button, DeveloperOnly, FormField, Notice, Panel, Select, Spinner, StatusBadge, useDeveloperMode } from "@airline/ui";
import { deskLabels, setDesk, useDesk, type Desk } from "../../platform/desk";
import { useModuleContext } from "../../platform/module-context";
import { DeskOverview } from "./DeskOverview";
import { HomeLists } from "./HomeLists";
import { HomeSearch } from "./HomeSearch";
import { HomeTask } from "./HomeTask";
import { EnvironmentHealthHost } from "../../runtime/EnvironmentHealthHost";
import { EnvironmentSelector } from "../../runtime/EnvironmentSelector";
import { RunInvitation } from "./RunInvitation";
import { presetLabel, roleLabels, stationTime } from "./presentation";
import styles from "./Home.module.css";
import { useHomeScroll } from "./use-home-scroll";
import { TrainingComparisonHost } from "../../runtime/TrainingComparisonHost";
import { useTrainingSource } from "../../runtime/use-training-source";
import { RetiredFlightsHost } from "./RetiredFlightsHost";
import { RampDependenciesHost } from "./RampDependenciesHost";

// The desk the landing last showed in this document. Switching desk starts a new task.
let landedDesk: Desk | null = null;

export default function Home() {
  const { runtime, workspace } = useModuleContext(), navigate = useNavigate(), destination = useParams()["*"];
  const [parameters, setParameters] = useSearchParams(), explicitRunId = parameters.get("runId"), requestedQuery = parameters.get("q");
  const developer = useDeveloperMode(), chosenDesk = useDesk();
  const deskReady = (value: Desk) => workspace.modules.some(module => module.id === (value === "lobby" ? "passenger-desk" : "gate") && module.status === "ready");
  const offered = (["lobby", "gate"] as const).filter(deskReady);
  // One available desk needs no question. Developer mode never blocks on the choice.
  const desk: Desk | null = chosenDesk && deskReady(chosenDesk) ? chosenDesk : offered.length === 1 ? offered[0]! : developer || !offered.length ? "lobby" : null;
  const subscribe = useCallback((listener: () => void) => runtime.subscribe(listener), [runtime]);
  const read = useCallback(() => runtime.snapshot(), [runtime]);
  const subscribeSelection = useCallback((listener: () => void) => runtime.selection.subscribe(listener), [runtime]);
  const readSelection = useCallback(() => runtime.selection.snapshot(), [runtime]);
  const frame = useSyncExternalStore(subscribe, read), selection = useSyncExternalStore(subscribeSelection, readSelection);
  const source = useTrainingSource(workspace.mode === "training" && workspace.modules.some(module => module.id === "sources" && module.status === "ready"));
  const navigation = useRef(0), [navigationError, setNavigationError] = useState<string | null>(null);
  const [joiningReplacement, setJoiningReplacement] = useState(false);
  const [runProblem, setRunProblem] = useState<string | null>(null);
  useEffect(() => () => { ++navigation.current; runtime.cancelEnvironmentSelection?.(); runtime.retireResources("home"); }, [runtime]);
  useEffect(() => { ++navigation.current; runtime.cancelEnvironmentSelection?.(); setNavigationError(null); setJoiningReplacement(false); }, [runtime, destination, explicitRunId]);
  useEffect(() => {
    const resource = runtime.resource("home"), lease = resource.capture();
    setRunProblem(null);
    // A remembered reference confers no authority. Validate its exact assignment.
    void Promise.all([runtime.refreshEnvironments?.(), runtime.refreshRuns()]).then(async () => {
      if (!lease.isCurrent()) return;
      const assigned = runtime.snapshot().runs.filter(run => run.status === "active");
      // An agent with one active operation lands in it. Choosing among several stays explicit.
      const only = !developer && assigned.length === 1 ? assigned[0]!.runId : null, remembered = runtime.rememberedRun();
      // A remembered reference that is no longer assigned must not strand an agent who has one operation.
      const id = explicitRunId ?? (remembered && (!only || runtime.snapshot().runs.some(run => run.runId === remembered)) ? remembered : only);
      if (!id) return;
      const current = runtime.snapshot();
      if (!current.runs.some(run => run.runId === id)) { setRunProblem("This exact operating run is unavailable in the current workspace. Choose an assigned run."); return; }
      if (current.phase === "ready" && current.view?.snapshot.runId === id) return;
      await runtime.attach(id);
    }).catch(() => undefined).finally(() => resource.dispose());
    return () => resource.dispose();
  }, [runtime, explicitRunId, developer]);
  const snapshot = frame.phase === "ready" && !runProblem && (!explicitRunId || frame.view?.snapshot.runId === explicitRunId) ? frame.view?.snapshot : null;
  const replacementRunId = snapshot?.run.status === "replaced" ? snapshot.run.replacementRunId : undefined;
  const operatingMessage = frame.message ?? (replacementRunId ? "Run replaced. Join its replacement explicitly." : null);
  const homePath = `/workspaces/${encodeURIComponent(workspace.id)}/home`;
  const saveScroll = useHomeScroll(runtime, snapshot ? JSON.stringify([snapshot.runId, destination || "home"]) : null);
  const enterLobby = useCallback(async (path: string, station: string | undefined, select: (current: Snapshot) => void) => {
    const attempt = ++navigation.current, resource = runtime.resource("home"), lease = resource.capture();
    setNavigationError(null);
    try {
      const admitted = runtime.snapshot();
      if (admitted.context?.runRole !== "observer" && admitted.view?.snapshot.run.status === "active" && station) await runtime.register("lobby", station);
      const current = runtime.snapshot();
      if (!lease.isCurrent() || attempt !== navigation.current || current.phase !== "ready" || !current.view) return;
      select(current.view.snapshot);
      if (!runtime.selection.snapshot().error) navigate(path);
    } catch (failure) {
      if (lease.isCurrent() && attempt === navigation.current) setNavigationError(failure instanceof Error ? failure.message : "The selected operating record could not be opened.");
    } finally { resource.dispose(); }
  }, [runtime, navigate]);

  async function joinReplacement() {
    const original = runtime.snapshot();
    const target = original.phase === "ready" && original.view?.snapshot.run.status === "replaced" ? original.view.snapshot.run.replacementRunId : undefined;
    if (!target || joiningReplacement) return;
    saveScroll();
    const attempt = ++navigation.current, resource = runtime.resource("home"), lease = resource.capture();
    setJoiningReplacement(true);
    setNavigationError(null);
    try {
      await runtime.rejoin();
      const current = runtime.snapshot();
      // An authorized rejoin intentionally replaces the old resource lease.
      // Only its exact returned target may complete this still-mounted intent.
      if (attempt !== navigation.current || current.phase !== "ready" || current.view?.snapshot.runId !== target) return;
      navigate(`${homePath}?${new URLSearchParams({ runId: target })}`);
    } catch (failure) {
      if (lease.isCurrent() && attempt === navigation.current) setNavigationError(failure instanceof Error ? failure.message : "The replacement could not be joined. Keep the original context and try its explicit action again.");
    } finally {
      if (attempt === navigation.current) setJoiningReplacement(false);
      resource.dispose();
    }
  }
  const passengerReady = workspace.modules.some(module => module.id === "passenger-desk" && module.status === "ready");
  function passengerPath(path: string, runId: string) { return `/workspaces/${encodeURIComponent(workspace.id)}/passenger-desk/${path}/overview?${new URLSearchParams({ runId })}`; }
  // The header search arrives as a query. Apply it once to the current operation, then drop it from the address.
  useEffect(() => {
    if (!requestedQuery || !snapshot || destination) return;
    runtime.selection.updateDraft({ q: requestedQuery, kind: "all" });
    void runtime.selection.search(runtime);
    setParameters(current => { const next = new URLSearchParams(current); next.delete("q"); return next; }, { replace: true });
  }, [runtime, requestedQuery, snapshot?.runId, destination]);
  // A search belongs to the desk it was made at. Returning to the same desk keeps it.
  useEffect(() => {
    if (!desk) return;
    if (landedDesk && landedDesk !== desk) runtime.selection.clearSearch();
    landedDesk = desk;
  }, [runtime, desk]);
  function recordPath(path: string, runId: string) { return `${homePath}/${path}?${new URLSearchParams({ runId })}`; }
  useEffect(() => {
    const current = runtime.snapshot(), selected = runtime.selection.snapshot();
    if (!destination || !explicitRunId || current.phase !== "ready" || current.view?.snapshot.runId !== explicitRunId || !current.runs.some(run => run.runId === explicitRunId)) return;
    const [kind, id, task, extra] = destination.split("/");
    if (extra || !id || task !== "lobby" && task !== "gate") return;
    if (kind === "flights") {
      const flight = current.view.snapshot.state.flights.find(candidate => candidate.id === id);
      if (!flight || selected.flightId === id && selected.task === task && (task !== "lobby" || !selected.reservationId)) return;
      if (task === "gate") runtime.selection.selectFlight(current.view.snapshot, id, "gate");
      else void enterLobby(recordPath(destination, explicitRunId), flight.departureStation, actual => runtime.selection.selectFlight(actual, id, "lobby"));
    } else if (kind === "reservations" && task === "lobby") {
      const reservation = current.view.snapshot.state.reservations.find(candidate => candidate.id === id);
      if (!reservation || selected.reservationId === id && selected.task === "lobby") return;
      const leg = current.view.snapshot.state.passengerLegs.find(candidate => reservation.passengerIds.includes(candidate.passengerId));
      const flight = current.view.snapshot.state.flights.find(candidate => candidate.id === leg?.flightLegId);
      void enterLobby(recordPath(destination, explicitRunId), flight?.departureStation, actual => runtime.selection.selectReservation(actual, id));
    }
  }, [runtime, destination, explicitRunId, frame.phase, frame.view?.snapshot.runId, enterLobby, homePath]);
  function openFlight(flight: Flight, task: "lobby" | "gate") {
    if (!snapshot) return;
    saveScroll();
    if (task === "lobby") {
      // Lobby opens the flight's passenger list directly. The reservation picker remains for workspaces without Lobby.
      void enterLobby(passengerReady ? passengerPath(`flights/${encodeURIComponent(flight.id)}`, snapshot.runId) : recordPath(`flights/${encodeURIComponent(flight.id)}/lobby`, snapshot.runId), flight.departureStation, current => runtime.selection.selectFlight(current, flight.id, "lobby"));
      return;
    }
    ++navigation.current;
    setNavigationError(null);
    runtime.selection.selectFlight(snapshot, flight.id, task);
    if (workspace.modules.some(module => module.id === "gate" && module.status === "ready")) {
      navigate(`/workspaces/${encodeURIComponent(workspace.id)}/gate/flights/${encodeURIComponent(flight.id)}/boarding?${new URLSearchParams({ runId: snapshot.runId })}`);
      return;
    }
    navigate(recordPath(`flights/${encodeURIComponent(flight.id)}/${task}`, snapshot.runId));
  }
  function openReservation(reservation: Reservation) {
    if (!snapshot) return;
    saveScroll();
    const leg = snapshot.state.passengerLegs.find(candidate => reservation.passengerIds.includes(candidate.passengerId));
    const flight = snapshot.state.flights.find(candidate => candidate.id === leg?.flightLegId);
    void enterLobby(passengerReady ? passengerPath(`reservations/${encodeURIComponent(reservation.id)}`, snapshot.runId) : recordPath(`reservations/${encodeURIComponent(reservation.id)}/lobby`, snapshot.runId), flight?.departureStation, current => runtime.selection.selectReservation(current, reservation.id));
  }
  function openPassenger() {
    const current = runtime.snapshot(), selected = runtime.selection.snapshot();
    if (!snapshot || current.phase !== "ready" || current.view?.snapshot.runId !== snapshot.runId || !workspace.modules.some(module => module.id === "passenger-desk" && module.status === "ready")) return;
    const [kind, id, task, extra] = (destination ?? "").split("/");
    if (!id || extra || task !== "lobby" || selected.task !== "lobby" || kind === "flights" && selected.flightId !== id || kind === "reservations" && selected.reservationId !== id || kind !== "flights" && kind !== "reservations") return;
    saveScroll(); ++navigation.current;
    navigate(`/workspaces/${encodeURIComponent(workspace.id)}/passenger-desk/${kind}/${encodeURIComponent(id)}/overview?${new URLSearchParams({ runId: snapshot.runId })}`);
  }
  const runOptions = frame.runs.map(run => ({ value: run.runId, label: developer ? `${presetLabel(run.preset)} · ${run.runId.slice(0, 8)} · ${run.status === "active" ? "Active" : "Replaced"}` : `${presetLabel(run.preset)}${run.status === "active" ? "" : " · Replaced"}` }));
  const chooseRun = (runId: string) => { saveScroll(); ++navigation.current; runtime.cancelEnvironmentSelection?.(); setNavigationError(null); setRunProblem(null); navigate(`${homePath}?${new URLSearchParams({ runId })}`); };
  const runPicker = <div className={styles.runPicker}><FormField id="home-run" label={developer ? "Operating run" : "Operation"}>{props => <Select {...props} aria-label={developer ? "Operating run" : "Operation"} value={snapshot?.runId ?? ""} options={runOptions} placeholder={developer ? "Choose an assigned run" : "Choose an operation"} disabled={frame.phase === "loading"} onValueChange={chooseRun} />}</FormField></div>;
  if (!desk) return <section className={styles.home}><div className={styles.heading}><div><h1>Choose your desk</h1><p>Pick where you are working. You can switch from the sidebar at any time.</p></div></div><div className={styles.deskChoice}>{offered.map(value => <Button key={value} variant="secondary" className={styles.deskOption} onClick={() => setDesk(value)}><strong>{deskLabels[value]}</strong><span>{value === "lobby" ? "Find passengers. Check in, seats, bags and boarding passes." : "Open a departure. Readiness, boarding and closeout."}</span></Button>)}</div></section>;
  // An agent needs the picker only when several operations exist and none is open.
  const agentNeedsRun = !developer && !snapshot && frame.phase !== "loading" && frame.runs.length >= 1;
  return <section className={styles.home}>
    <div className={styles.heading}><div><h1>{desk === "gate" ? "Departures" : "Find a passenger"}</h1><p>{desk === "gate" ? "Open a departure to manage boarding." : "Search by name, PNR or flight, or open a departure."}</p></div>{(developer || agentNeedsRun) && runPicker}</div>
    <DeveloperOnly className={styles.developerStack}>
    <EnvironmentSelector environments={frame.environments ?? []} selectedRunId={snapshot?.runId} pending={frame.phase === "loading"} onSelect={async (environmentId, runId) => {
      if (!runtime.selectEnvironment) return;
      saveScroll(); const attempt = ++navigation.current;
      const selected = await runtime.selectEnvironment(environmentId, runId);
      if (selected && attempt === navigation.current) { setRunProblem(null); setNavigationError(null); navigate(`${homePath}?${new URLSearchParams({ runId: selected })}`); }
    }} />
    <RunInvitation runtime={runtime} destination={JSON.stringify([destination, explicitRunId])} onJoined={runId => { saveScroll(); ++navigation.current; setNavigationError(null); setRunProblem(null); navigate(`${homePath}?${new URLSearchParams({ runId })}`); }} />
    </DeveloperOnly>
    {runProblem && <Notice tone="warning" title={developer ? "Operating run unavailable" : "Operation unavailable"}>{developer ? runProblem : "This operation is not available to you. Choose another or ask your supervisor."}</Notice>}
    {operatingMessage && (developer || frame.phase === "blocked" || replacementRunId) && <Notice tone={frame.phase === "blocked" ? "danger" : "warning"} title={frame.phase === "blocked" ? "Operating access unavailable" : developer ? "Operating update" : "This operation was replaced"} action={replacementRunId ? <Button variant="secondary" loading={joiningReplacement} onClick={() => void joinReplacement()}>{developer ? "Join replacement" : "Continue in the current operation"}</Button> : <Button variant="secondary" onClick={() => void runtime.refresh()}>{developer ? "Refresh operating context" : "Try again"}</Button>}>{developer ? operatingMessage : replacementRunId ? "Continue in the current operation to keep working." : operatingMessage}</Notice>}
    {frame.phase === "idle" && (developer ? <Notice title="Choose your operating run">Select your authorized synthetic environment or an exact assigned run above.</Notice> : <Notice title={frame.runs.length ? "Choose an operation" : "No operation is assigned to you"}>{frame.runs.length ? "Choose the operation you are working in." : "Ask your supervisor to assign you to an operation."}</Notice>)}
    {frame.phase === "loading" && <Spinner label={developer ? "Opening the current operating context" : "Opening your desk"} />}
    <DeveloperOnly className={styles.developerStack}><EnvironmentHealthHost runtime={runtime} moduleId="home" />
    {snapshot && <RetiredFlightsHost />}
    {snapshot && <RampDependenciesHost />}</DeveloperOnly>
    {snapshot && frame.context && <>
      <DeveloperOnly className={styles.developerStack}><Panel title="Operating context" aria-label="Operating context"><dl className={styles.contextFacts}><div><dt>Run</dt><dd>{presetLabel(snapshot.run.preset)} · {snapshot.runId.slice(0, 8)}</dd></div>{frame.context.environment && <div><dt>Environment</dt><dd>{frame.context.environment.name} · Generation {frame.context.environment.bindingGeneration} · Participation revision {frame.context.environment.participationVersion}</dd></div>}<div><dt>Role</dt><dd>{roleLabels[frame.context.runRole]}</dd></div><div><dt>Workspace</dt><dd>{workspace.name}</dd></div><div><dt>Clock</dt><dd>{snapshot.clock.state === "paused" ? "Paused" : "Running"} · {snapshot.clock.speed}× · {stationTime(snapshot.clock.simulationTime, snapshot.state.stations.find(station => station.code === selection.draft.station)?.timeZone)} simulation</dd></div><div><dt>Delivery</dt><dd><StatusBadge tone={frame.connection === "Current" ? "success" : "warning"}>{frame.connection}</StatusBadge></dd></div><div><dt>Workstation</dt><dd>{frame.workstation ? `${frame.workstation.station} · ${frame.workstation.mode}` : "Read only"}</dd></div></dl></Panel>
      {frame.context.training && <TrainingComparisonHost runtime={runtime} source={source} moduleId="home" />}</DeveloperOnly>
      {!developer && frame.connection !== "Current" && <Notice tone="warning" title="Reconnecting">Information on this screen may be out of date until the connection returns.</Notice>}
      {selection.error && <Notice tone="danger" title="Search or selection could not be applied">{selection.error}</Notice>}
      {navigationError && <Notice tone="danger" title="Selected record could not be opened">{navigationError}</Notice>}
      {destination ? <div className={styles.task}><div><Button variant="secondary" onClick={() => { saveScroll(); ++navigation.current; runtime.selection.setTask("home"); navigate(homePath); }}>Back to search</Button></div>{explicitRunId ? <HomeTask destination={destination} state={snapshot.state} selection={selection} controller={runtime.selection} openReservation={openReservation} openPassenger={openPassenger} /> : <Notice title="This record is not open">Return to search and open the flight or reservation again.</Notice>}</div> : <div className={styles.grid}><div className={styles.primary}><Panel title={desk === "gate" ? "Find a flight" : "Search"}><HomeSearch runtime={runtime} selection={selection} stations={snapshot.state.stations} focus /></Panel><HomeLists runtime={runtime} state={snapshot.state} selection={selection} desk={desk} openFlight={openFlight} openReservation={openReservation} /></div><DeskOverview state={snapshot.state} selection={selection} desk={desk} openReservation={openReservation} /></div>}
    </>}
  </section>;
}
