import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import type { Flight, Reservation, Snapshot } from "@airline/contracts";
import { Button, FormField, Notice, Panel, Select, Spinner, StatusBadge } from "@airline/ui";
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

export default function Home() {
  const { runtime, workspace } = useModuleContext(), navigate = useNavigate(), destination = useParams()["*"];
  const [parameters] = useSearchParams(), explicitRunId = parameters.get("runId");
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
      const id = explicitRunId ?? runtime.rememberedRun();
      if (!id) return;
      const current = runtime.snapshot();
      if (!current.runs.some(run => run.runId === id)) { setRunProblem("This exact operating run is unavailable in the current workspace. Choose an assigned run."); return; }
      if (current.phase === "ready" && current.view?.snapshot.runId === id) return;
      await runtime.attach(id);
    }).catch(() => undefined).finally(() => resource.dispose());
    return () => resource.dispose();
  }, [runtime, explicitRunId]);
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
      void enterLobby(recordPath(`flights/${encodeURIComponent(flight.id)}/lobby`, snapshot.runId), flight.departureStation, current => runtime.selection.selectFlight(current, flight.id, "lobby"));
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
    void enterLobby(recordPath(`reservations/${encodeURIComponent(reservation.id)}/lobby`, snapshot.runId), flight?.departureStation, current => runtime.selection.selectReservation(current, reservation.id));
  }
  function openPassenger() {
    const current = runtime.snapshot(), selected = runtime.selection.snapshot();
    if (!snapshot || current.phase !== "ready" || current.view?.snapshot.runId !== snapshot.runId || !workspace.modules.some(module => module.id === "passenger-desk" && module.status === "ready")) return;
    const [kind, id, task, extra] = (destination ?? "").split("/");
    if (!id || extra || task !== "lobby" || selected.task !== "lobby" || kind === "flights" && selected.flightId !== id || kind === "reservations" && selected.reservationId !== id || kind !== "flights" && kind !== "reservations") return;
    saveScroll(); ++navigation.current;
    navigate(`/workspaces/${encodeURIComponent(workspace.id)}/passenger-desk/${kind}/${encodeURIComponent(id)}/overview?${new URLSearchParams({ runId: snapshot.runId })}`);
  }
  return <section className={styles.home}>
    <div className={styles.heading}><div><h1>Home</h1><p>Find the exact dated flight and reservation in your operating run.</p></div><div className={styles.runPicker}><FormField id="home-run" label="Operating run">{props => <Select {...props} aria-label="Operating run" value={snapshot?.runId ?? ""} options={frame.runs.map(run => ({ value: run.runId, label: `${presetLabel(run.preset)} · ${run.runId.slice(0, 8)} · ${run.status === "active" ? "Active" : "Replaced"}` }))} placeholder="Choose an assigned run" disabled={frame.phase === "loading"} onValueChange={runId => { saveScroll(); ++navigation.current; runtime.cancelEnvironmentSelection?.(); setNavigationError(null); setRunProblem(null); navigate(`${homePath}?${new URLSearchParams({ runId })}`); }} />}</FormField></div></div>
    <EnvironmentSelector environments={frame.environments ?? []} selectedRunId={snapshot?.runId} pending={frame.phase === "loading"} onSelect={async (environmentId, runId) => {
      if (!runtime.selectEnvironment) return;
      saveScroll(); const attempt = ++navigation.current;
      const selected = await runtime.selectEnvironment(environmentId, runId);
      if (selected && attempt === navigation.current) { setRunProblem(null); setNavigationError(null); navigate(`${homePath}?${new URLSearchParams({ runId: selected })}`); }
    }} />
    <RunInvitation runtime={runtime} destination={JSON.stringify([destination, explicitRunId])} onJoined={runId => { saveScroll(); ++navigation.current; setNavigationError(null); setRunProblem(null); navigate(`${homePath}?${new URLSearchParams({ runId })}`); }} />
    {runProblem && <Notice tone="warning" title="Operating run unavailable">{runProblem}</Notice>}
    {operatingMessage && <Notice tone={frame.phase === "blocked" ? "danger" : "warning"} title={frame.phase === "blocked" ? "Operating access unavailable" : "Operating update"} action={replacementRunId ? <Button variant="secondary" loading={joiningReplacement} onClick={() => void joinReplacement()}>Join replacement</Button> : <Button variant="secondary" onClick={() => void runtime.refresh()}>Refresh operating context</Button>}>{operatingMessage}</Notice>}
    {frame.phase === "idle" && <Notice title="Choose your operating run">Select your authorized synthetic environment or an exact assigned run above.</Notice>}
    {frame.phase === "loading" && <Spinner label="Opening the current operating context" />}
    <EnvironmentHealthHost runtime={runtime} moduleId="home" />
    {snapshot && <RetiredFlightsHost />}
    {snapshot && <RampDependenciesHost />}
    {snapshot && frame.context && <>
      <Panel title="Operating context" aria-label="Operating context"><dl className={styles.contextFacts}><div><dt>Run</dt><dd>{presetLabel(snapshot.run.preset)} · {snapshot.runId.slice(0, 8)}</dd></div>{frame.context.environment && <div><dt>Environment</dt><dd>{frame.context.environment.name} · Generation {frame.context.environment.bindingGeneration} · Participation revision {frame.context.environment.participationVersion}</dd></div>}<div><dt>Role</dt><dd>{roleLabels[frame.context.runRole]}</dd></div><div><dt>Workspace</dt><dd>{workspace.name}</dd></div><div><dt>Clock</dt><dd>{snapshot.clock.state === "paused" ? "Paused" : "Running"} · {snapshot.clock.speed}× · {stationTime(snapshot.clock.simulationTime, snapshot.state.stations.find(station => station.code === selection.draft.station)?.timeZone)} simulation</dd></div><div><dt>Delivery</dt><dd><StatusBadge tone={frame.connection === "Current" ? "success" : "warning"}>{frame.connection}</StatusBadge></dd></div><div><dt>Workstation</dt><dd>{frame.workstation ? `${frame.workstation.station} · ${frame.workstation.mode}` : "Read only"}</dd></div></dl></Panel>
      {frame.context.training && <TrainingComparisonHost runtime={runtime} source={source} moduleId="home" />}
      {selection.error && <Notice tone="danger" title="Search or selection could not be applied">{selection.error}</Notice>}
      {navigationError && <Notice tone="danger" title="Selected record could not be opened">{navigationError}</Notice>}
      {destination ? <div className={styles.task}><div><Button variant="secondary" onClick={() => { saveScroll(); ++navigation.current; runtime.selection.setTask("home"); navigate(homePath); }}>Back to Home</Button></div>{explicitRunId ? <HomeTask destination={destination} state={snapshot.state} selection={selection} controller={runtime.selection} openReservation={openReservation} openPassenger={openPassenger} /> : <Notice title="Selected context unavailable">Open the exact dated flight or reservation from Home. This address has no originating run reference.</Notice>}</div> : <div className={styles.grid}><div className={styles.primary}><Panel title="Search your operation"><HomeSearch runtime={runtime} selection={selection} stations={snapshot.state.stations} /></Panel><HomeLists runtime={runtime} state={snapshot.state} selection={selection} openFlight={openFlight} openReservation={openReservation} /></div><DeskOverview state={snapshot.state} selection={selection} openReservation={openReservation} /></div>}
    </>}
  </section>;
}
