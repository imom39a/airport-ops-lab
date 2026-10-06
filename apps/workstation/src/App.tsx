import { ClientNamingSetup, ClientNamingStrip, useClientNaming } from "./ClientNaming";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Home,
  Users,
  ScanLine,
  SlidersHorizontal,
  Plane,
  ChevronRight,
  Search,
  Clock3,
  X,
  MapPin,
} from "lucide-react";
import { useDesk } from "./api";
import { usePlatform } from "./platform-api";
import { TrainingOverlay } from "./TrainingOverlay";
import { WorkspaceAdmin } from "./WorkspaceAdmin";
import { fullName, status, time, badge } from "./presentation";
import { reconcilePartyReceipt, type PartyResult } from "./operation-feedback";
import { Entry } from "./Entry";
import { FlightHeader } from "./FlightHeader";
import { HomeScreen, type HomeSearchCache } from "./HomeScreen";
import { TaskTabs, TaskPanel, ActionFeedback } from "./TaskTabs";
import { Roster, Seats, Documents, Bags, History, type RosterFilters } from "./PassengerWorkspace";
import { Gate, Reconcile } from "./GateWorkspace";
import { Controls } from "./RunControls";
import { ScannerEmulator } from "./ScannerEmulator";
import { useGateReader } from "./scanner-client";
import { StationWorkspace } from "./StationWorkspace";
import { revalidateStationRead, stationDetailPath, type StationCache } from "./station-api";
import { stationFlightDetailSchema } from "@airline/contracts";
import { flightWorkLimit } from "./flight-work";

export function App() {
  return window.location.pathname === "/scanner" ? <ScannerEmulator /> : <WorkstationApp />;
}
function WorkstationApp() {
  const desk = useDesk();
  const platform = usePlatform(desk);
  const [showNaming, setShowNaming] = useState(false);
  const [importedPending, setImportedPending] = useState(false);
  const { snapshot, session } = desk;
  const [screen, setScreen] = useState("home"),
    [tab, setTab] = useState("Overview"),
    [flightId, setFlight] = useState(""),
    [pnrId, setPnr] = useState(""),
    [activeId, setActive] = useState(""),
    [gateActiveId, setGateActive] = useState(""),
    [selected, setSelected] = useState<string[]>([]),
    [recent, setRecent] = useState<string[]>([]),
    [showControls, setControls] = useState(false),
    [holdDialog, setHoldDialog] = useState(false),
    [reason, setReason] = useState(""),
    [partyResults, setPartyResults] = useState<PartyResult[]>([]),
    [partyRun, setPartyRun] = useState("");
  const namingWorkspaceId = screen === "workspaces" ? "" : screen === "station" ? platform.workspaceId : snapshot ? desk.runContext?.workspaceId ?? desk.runContext?.id ?? "" : platform.workspaceId;
  const namingAuthority = screen === "station" ? platform.workspace : snapshot ? desk.runContext : platform.workspace;
  const namingTenantId = namingAuthority?.tenantId;
  const naming = useClientNaming(desk, namingWorkspaceId, JSON.stringify([
    platform.context?.tenants.find(tenant => tenant.id === namingTenantId)?.role,
    namingAuthority?.role, namingAuthority?.airlines, namingAuthority?.stations, namingAuthority?.capabilities,
  ]));
  const holdButton = useRef<HTMLButtonElement>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const previousRun = useRef("");
  const [gateTab, setGateTab] = useState("Boarding");
  const homeCache = useRef<HomeSearchCache | null>(null);
  const rosterCache = useRef<Record<string, RosterFilters>>({});
  const lastDesk = useRef("home");
  const positions = useRef<Record<string, number>>({});
  const stationCache = useRef<StationCache | null>(null);
  const stationCacheKey = useRef("");
  const stationRunId = platform.workspace?.mode === "connected" ? undefined : snapshot?.runId ?? localStorage.getItem("airline-run") ?? undefined;
  const stationKey = JSON.stringify([session?.actorId, platform.workspace, stationRunId, stationRunId === snapshot?.runId ? snapshot?.run.status : undefined]);
  const stationActive = useRef({ key: stationKey, screen });
  stationActive.current = { key: stationKey, screen };
  if (stationCacheKey.current !== stationKey) { stationCache.current = null; stationCacheKey.current = stationKey; }
  const screenKey = `${screen}:${screen === "lobby" ? `${pnrId}:${tab}` : screen === "gate" ? `${flightId}:${gateTab}` : ""}`;
  const rememberNavigation = (next: string) => {
    positions.current[screenKey] = window.scrollY;
    if (["home", "lobby", "gate", "station"].includes(screen)) lastDesk.current = screen;
    setScreen(next);
  };
  const navigate = async (next: string) => {
    if (screen === "gate" && gateTab === "Boarding" && next !== "gate" && !await scanner.pause()) return;
    rememberNavigation(next);
  };
  const changeTab = (next: string) => {
    positions.current[screenKey] = window.scrollY;
    setTab(next);
  };
  const changeGateTab = async (next: string) => {
    if (screen === "gate" && gateTab === "Boarding" && next !== "Boarding" && !await scanner.pause()) return;
    positions.current[screenKey] = window.scrollY;
    setGateTab(next);
  };
  useLayoutEffect(() => {
    window.scrollTo(0, positions.current[screenKey] ?? 0);
  }, [screenKey, snapshot?.runId]);
  useEffect(() => {
    if (snapshot && previousRun.current !== snapshot.runId) {
      previousRun.current = snapshot.runId;
      setFlight(snapshot.state.flights[0]?.id ?? "");
      setPnr("");
      setActive("");
      setGateActive("");
      setSelected([]);
      setRecent([]);
      const saved = sessionStorage.getItem(
        `airline-party-v1:${session?.actorId}:${snapshot.runId}`,
      );
      try {
        setPartyResults(saved ? JSON.parse(saved) : []);
      } catch {
        setPartyResults([]);
      }
      setPartyRun(snapshot.runId);
      setScreen("home");
      setTab("Overview");
      setGateTab("Boarding");
      homeCache.current = null;
      rosterCache.current = {};
      positions.current = {};
      lastDesk.current = "home";
    }
  }, [snapshot?.runId]);
  useEffect(() => {
    if (snapshot && partyRun === snapshot.runId)
      sessionStorage.setItem(
        `airline-party-v1:${session?.actorId}:${snapshot.runId}`,
        JSON.stringify(partyResults),
      );
  }, [partyResults, partyRun, snapshot?.runId, session?.actorId]);
  useEffect(() => {
    const operation = desk.completedOperation;
    if (!operation) return;
    setPartyResults((rows) => reconcilePartyReceipt(rows, operation.receipt));
    if (
      operation.receipt.command === "checkIn" &&
      operation.receipt.outcome.status === "committed"
    )
      setSelected((ids) =>
        ids.filter((id) => id !== operation.envelope.payload.passengerLegId),
      );
  }, [desk.completedOperation]);
  const state = snapshot?.state;
  const flight =
    state?.flights.find((f) => f.id === flightId) ?? state?.flights[0];
  const pnr = state?.reservations.find((p) => p.id === pnrId);
  const active = state?.passengerLegs.find(
    (p) => p.id === (screen === "gate" ? gateActiveId : activeId) &&
      p.flightLegId === flight?.id &&
      (screen !== "lobby" || pnr?.passengerIds.includes(p.passengerId)),
  );
  const activePerson = state?.passengers.find(
    (p) => p.id === active?.passengerId,
  );
  const inCurrentTask = (command: string, payload: Record<string, unknown>) => (
    screen === "gate" && payload.flightLegId === flight?.id && (
      gateTab === "Boarding" && ["acknowledgeReadiness", "bindReader", "startBoarding", "pauseBoarding", "boardPassenger"].includes(command) ||
      gateTab === "Closeout" && command === "closeoutFlight"
    ) || screen === "lobby" && (
      tab === "Overview" && command === "checkIn" && partyResults.some(row => row.passengerLegId === payload.passengerLegId) ||
      active && (
        payload.passengerLegId === active.id && (
          tab === "Seats" && command === "assignSeat" ||
          tab === "Bags" && command === "acceptBag" ||
          holdDialog && command === "resolveHold"
        ) || ["printDocument", "reprintDocument"].includes(command) && (
          state?.boardingDocuments.some(document => document.id === payload.documentId && document.passengerLegId === active.id) ||
          tab === "Bags" && state?.bags.some(bag => bag.id === payload.documentId && bag.passengerLegId === active.id)
        )
      )
    )
  );
  const original = desk.uncertain?.envelope;
  // Party outcomes have a dedicated recovery control below their check-in action.
  const localRecovery = original && inCurrentTask(original.command, original.payload);
  const completed = desk.completedOperation;
  const localError = desk.error && !(desk.receipt?.outcome.status === "rejected" &&
    desk.error === desk.receipt.outcome.message && completed?.receipt.operationId === desk.receipt.operationId &&
    inCurrentTask(completed.envelope.command, completed.envelope.payload)) ? desk.error : "";
  const role =
    session?.memberships.find((m) => m.runId === snapshot?.runId)?.role ??
    (snapshot?.run.kind === "visitor" ? "visitor-agent" : "");
  const readonly = role === "observer";
  const originalSimScan = desk.uncertain?.envelope;
  const readerHasUnconfirmedSimScan = desk.uncertain?.runId === snapshot?.runId &&
    originalSimScan?.command === "boardPassenger" && originalSimScan.payload.readerId === desk.workstation?.readerId;
  const movementLimit = flightWorkLimit(flight);
  const scannerBoardingActive = screen === "gate" && gateTab === "Boarding" && !readerHasUnconfirmedSimScan && !movementLimit;
  const scanner = useGateReader(desk, scannerBoardingActive, flight?.id ?? "", readonly || !!movementLimit);
  const previousNaming = useRef<string | null>(null);
  useEffect(() => {
    const capture = naming.association?.captureReference ?? null;
    if (previousNaming.current && capture !== previousNaming.current) void scanner.pause();
    previousNaming.current = capture;
  }, [naming.association?.captureReference]);
  const station =
    desk.workstation?.station ?? flight?.departureStation ?? "JFK";
  const stationZone = state?.stations.find((s) => s.code === station)?.timeZone;
  const criticalDisabled =
    !!movementLimit ||
    naming.blocked ||
    importedPending ||
    desk.busy ||
    !desk.workstation ||
    (!!flight && desk.workstation.station !== flight.departureStation) ||
    !!desk.uncertain ||
    desk.freshness !== "Current" ||
    readonly ||
    snapshot?.run.status !== "active";
  useEffect(() => {
    if (snapshot && !flightId && snapshot.state.flights[0])
      setFlight(snapshot.state.flights[0].id);
  }, [snapshot, flightId]);
  useEffect(() => {
    if (!holdDialog || !dialog.current) return;
    const element = dialog.current;
    element.showModal();
    element.querySelector<HTMLTextAreaElement>("textarea")?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const controls = Array.from(
        element.querySelectorAll<HTMLElement>(
          "button:not(:disabled), textarea, input:not(:disabled)",
        ),
      );
      const first = controls[0],
        last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    element.addEventListener("keydown", trap);
    return () => element.removeEventListener("keydown", trap);
  }, [holdDialog]);
  const openPnr = async (id: string) => {
    if (!state) return;
    if (screen === "gate" && gateTab === "Boarding" && !await scanner.pause()) return;
    const p = state.reservations.find((p) => p.id === id)!;
    const legs = state.passengerLegs.filter((l) =>
      p.passengerIds.includes(l.passengerId),
    );
    setPnr(id);
    if (id !== pnrId) {
      setSelected(legs.map(l => l.id).filter(id => !partyResults.some(row => row.passengerLegId === id && row.status === "Completed")));
      setActive(legs[0]?.id ?? "");
    }
    if (legs[0]) {
      if (legs[0].flightLegId !== flight?.id) {
        setGateActive("");
        setGateTab("Boarding");
      }
      setFlight(legs[0].flightLegId);
    }
    setRecent((ids) => [id, ...ids.filter((x) => x !== id)].slice(0, 5));
    rememberNavigation("lobby");
    if (id !== pnrId) setTab("Overview");
    setPartyResults((rows) =>
      rows.some((row) => legs.some((leg) => leg.id === row.passengerLegId))
        ? rows
        : [],
    );
    if (!readonly)
      desk
        .register(
          "lobby",
          state.flights.find((f) => f.id === legs[0]?.flightLegId)
            ?.departureStation ?? "JFK",
        )
        .catch((e) => desk.setError(e.message));
  };
  const openFlight = async (id: string, mode: string) => {
    const changed = id !== flight?.id;
    if (screen === "gate" && gateTab === "Boarding" && (changed || mode !== "gate") && !await scanner.pause()) return;
    if (changed) {
      setActive(""); setGateActive(""); setPnr(""); setSelected([]); setPartyResults([]);
      setTab("Overview"); setGateTab("Boarding");
    } else if (mode === "gate" && !gateActiveId) {
      setGateActive(activeId);
    }
    setFlight(id);
    rememberNavigation(mode);
    if (!readonly) desk.register(mode === "gate" ? "gate" : "lobby",
      state?.flights.find(f => f.id === id)?.departureStation ?? "JFK")
      .catch(e => desk.setError(e.message));
  };
  const restoreHoldFocus = () =>
    setTimeout(
      () =>
        (
          holdButton.current ?? document.getElementById(`traveller-${activeId}`)
        )?.focus(),
      0,
    );
  useEffect(() => {
    const operation = desk.completedOperation;
    if (holdDialog && operation?.envelope.command === "resolveHold" && operation.envelope.payload.passengerLegId === activeId && operation.receipt.outcome.status === "committed") {
      dialog.current?.close();
      setHoldDialog(false);
      setReason("");
      restoreHoldFocus();
    }
  }, [desk.completedOperation, activeId, holdDialog]);
  const checkIn = async () => {
    if (!state) return;
    const targets = [...selected];
    const initial: PartyResult[] = targets.map((id) => {
      const person = state.passengerLegs.find((p) => p.id === id)!;
      return {
        passengerLegId: id,
        name: fullName(
          state.passengers.find((p) => p.id === person.passengerId),
        ),
        status: "Not attempted",
        message: "Waiting for the preceding traveller outcome.",
      };
    });
    setPartyResults(initial);
    for (const id of targets) {
      const person = state.passengerLegs.find((p) => p.id === id)!;
      const update = (patch: Partial<PartyResult>) =>
        setPartyResults((rows) =>
          rows.map((row) =>
            row.passengerLegId === id ? { ...row, ...patch } : row,
          ),
        );
      const r = await desk.command(
        "checkIn",
        { passengerLegId: id },
        { passengerLegRevision: person.revision },
        {
          started: (envelope) =>
            update({
              operationId: envelope.operationId,
              status: "Recording",
              message: "Recording this traveller check-in.",
            }),
          unconfirmed: () =>
            update({
              status: "Unconfirmed",
              message:
                "Result not confirmed. Resolve the original request before continuing the party.",
            }),
          failed: (message) => update({ status: "Review required", message }),
        },
      );
      if (!r) break;
      update({
        status:
          r.outcome.status === "committed" ? "Completed" : "Review required",
        message: r.outcome.message,
      });
      if (r.outcome.status === "committed")
        setSelected((ids) => ids.filter((x) => x !== id));
    }
  };
  if (screen === "workspaces")
    return (
      <WorkspaceAdmin
        desk={desk}
        platform={platform}
        onReturn={() => navigate(snapshot || lastDesk.current === "station" ? lastDesk.current : "access")}
        onStarted={() => setScreen("home")}
        onStation={() => navigate("station")}
      />
    );
  if (screen === "station" && platform.workspace) return <StationWorkspace key={stationKey}
    desk={desk} workspace={platform.workspace} runId={stationRunId}
    initialStation={platform.workspace.stations.includes("*") || platform.workspace.stations.includes(desk.workstation?.station ?? "") ? desk.workstation?.station ?? "JFK" : platform.workspace.stations[0] ?? "JFK"}
    cache={stationCache} onWorkspaces={() => navigate("workspaces")}
    onDesk={snapshot && desk.runContext?.workspaceId === platform.workspace.id ? async () => {
      if (!await desk.refresh(snapshot.runId)) throw new Error("Current passenger desk access is unavailable. Continue with authorized Station movement details.");
      if (stationActive.current.key === stationKey && stationActive.current.screen === "station") await navigate("home");
    } : undefined}
    onWorkflow={snapshot && desk.runContext?.workspaceId === platform.workspace.id ? async (reference, mode, stillCurrent) => {
      const viewingStation = stationCache.current?.applied.station ?? "";
      const detail = stationFlightDetailSchema.parse(await desk.request(stationDetailPath(reference, viewingStation)));
      if (!stillCurrent() || stationActive.current.key !== stationKey || stationActive.current.screen !== "station" || stationCache.current?.contextId !== reference.contextId) return;
      await revalidateStationRead(desk, reference, viewingStation);
      if (!stillCurrent() || stationActive.current.key !== stationKey || stationActive.current.screen !== "station" || stationCache.current?.contextId !== reference.contextId) return;
      if (!detail.movement.workflows[mode] || reference.workspaceId !== platform.workspaceId || reference.runId !== snapshot.runId || reference.namespace !== `synthetic:${snapshot.runId}` || !state?.flights.some(flight => flight.id === reference.externalId)) throw new Error("This exact flight workflow is unavailable in the current source context.");
      await openFlight(reference.externalId, mode);
    } : undefined}
    clientContext={<><ClientNamingStrip naming={naming} onSetup={() => setShowNaming(true)} workLocation={`${desk.workstation?.station ?? "Unregistered"} · Station view`} />{showNaming && <ClientNamingSetup naming={naming} readOnly={platform.workspace.role === "observer"} onClose={() => setShowNaming(false)} />}</>}
  />;
  if (screen === "station") return <div className="app station-app"><header className="topbar"><div className="brand"><span className="brandmark"><Plane size={18} /></span><b>AIRLINE OPS LAB</b><span className="sim-label">STATION</span></div></header><div className="workarea"><main className="operational-main station-main"><h1>Station arrivals and departures</h1><div className="notice" role="alert">{platform.error || "Choose an authorized workspace to read station movements."}</div><button onClick={() => navigate("workspaces")}>Workspaces</button></main></div></div>;
  if (!snapshot || screen === "access")
    return (
      <Entry
        desk={desk}
        onWorkspaces={() => navigate("workspaces")}
        onReturn={snapshot ? () => navigate(lastDesk.current) : undefined}
      />
    );
  const legs = state!.passengerLegs.filter((p) => p.flightLegId === flight?.id);
  const bags = state!.bags.filter((b) =>
    legs.some((p) => p.id === b.passengerLegId),
  );
  const runContextName = desk.runContext
    ? `${platform.context?.tenants.find((t) => t.id === desk.runContext?.tenantId)?.name ?? desk.runContext.tenantId} · ${desk.runContext.name}`
    : "";
  const runContext = desk.runContext ? (
    <div className="run-context" aria-label="Current run context">
      <strong title={runContextName}>{runContextName}</strong>
      <span>
        {desk.runContext.mode} · {station} ·{" "}
        {desk.runContext.role.replaceAll("-", " ")}
      </span>
    </div>
  ) : null;
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brandmark">
            <Plane size={18} />
          </span>
          <span className="brand-identity">
            <b>AIRLINE OPS LAB</b>
            <span className="desk-status">{role.replaceAll("-", " ")} · {desk.freshness}</span>
          </span>
          <span className="sim-label">
            {desk.runContext?.mode === "training" ? "TRAINING" : "SIMULATION"}
          </span>
        </div>
        {runContext ?? (
          <div className="station">
            {station} station <span>·</span>{" "}
            {readonly
              ? "Observer view"
              : `${desk.workstation?.mode === "gate" ? "Gate" : "Lobby"} desk`}
          </div>
        )}
        <div className="clock">
          <Clock3 size={15} />
          <strong>{time(snapshot.clock.simulationTime, stationZone)}</strong>
          <span>
            {snapshot.clock.state === "paused" ? "Paused" : "Running"} ·{" "}
            {snapshot.clock.speed}×
          </span>
          <button onClick={() => setControls(!showControls)}>
            <SlidersHorizontal size={14} /> Run controls
          </button>
          <button onClick={async () => {
            try { await scanner.pause(); await desk.signout(); setScreen("access"); }
            catch (e) { desk.setError((e as Error).message); }
          }}>Sign out</button>
        </div>
      </header>

      <nav className="rail" aria-label="Workspaces" inert={showControls}>
        {[
          { id: "home", label: "Home", Icon: Home },
          { id: "lobby", label: "Lobby", Icon: Users },
          { id: "gate", label: "Gate", Icon: ScanLine },
          { id: "station", label: "Station", Icon: MapPin },
        ].map(({ id, label, Icon }) => (
          <button
            key={id}
            className={screen === id ? "active" : ""}
            aria-current={screen === id ? "page" : undefined}
            onClick={() =>
              id === "home" || id === "station"
                ? navigate(id)
                : flight && openFlight(flight.id, id)
            }
          >
            <Icon size={21} />
            <span>
              {label === "Boarded" && screen === "gate"
                ? `Boarded · ${legs.filter((p) => p.accepted && !p.boarded).length} remaining`
                : label}
            </span>
          </button>
        ))}
        <button onClick={() => navigate("workspaces")}>
          <SlidersHorizontal size={21} />
          <span>Workspaces</span>
        </button>
        <div className="rail-bottom">
          {station}
          <br />
          <span>LAB</span>
        </div>
      </nav>
      <div className="workarea" inert={showControls}>
        <div className="mobile-simulation" aria-label="Simulation clock state">
          Simulation ·{" "}
          {snapshot.clock.state === "paused" ? "Paused" : "Running"} ·{" "}
          {snapshot.clock.speed}×
        </div>
        {desk.runContext?.training && (
          <TrainingOverlay
            key={snapshot.runId}
            desk={desk}
            flight={flight}
            onPending={setImportedPending}
          />
        )}
        <div className="operating-context">
          <ClientNamingStrip naming={naming} onSetup={() => setShowNaming(true)} workLocation={`${station} · ${screen === "gate" && flight ? `Gate ${flight.gate}` : screen === "lobby" ? "Lobby" : "Home"}`} />
          {screen !== "home" ? <FlightHeader flight={flight} pnr={screen === "lobby" ? pnr : undefined} state={state!}
            modeLabel={desk.runContext?.mode === "training" ? "Training" : "Simulation"}
            clockLabel={`${snapshot.clock.state === "paused" ? "Paused" : "Running"} · ${snapshot.clock.speed}×`}
            auxiliary={<><span>{desk.runContext?.mode === "training" ? "Training" : "Simulation"} · {snapshot.clock.state === "paused" ? "Paused" : "Running"} · {snapshot.clock.speed}×</span>{runContext ?? <span>{station} · {role.replaceAll("-", " ")}</span>}</>}
          /> : <details className="mobile-run-details">
            <summary>{desk.runContext?.mode === "training" ? "Training" : "Simulation"} · {snapshot.clock.state === "paused" ? "Paused" : "Running"} · {snapshot.clock.speed}×</summary>
            <div>{runContext ?? <span>{station} · {role.replaceAll("-", " ")}</span>}</div>
          </details>}
        </div>
        {showNaming && <ClientNamingSetup key={desk.runContext?.workspaceId ?? desk.runContext?.id ?? platform.workspaceId} naming={naming} readOnly={readonly} onClose={() => setShowNaming(false)} />}
        {(localError ||
          (desk.uncertain && !localRecovery) ||
          desk.freshness !== "Current" ||
          snapshot.run.status !== "active") && (
          <div className="notice" role={localError ? "alert" : "status"}>
            <b>
              {desk.uncertain
                ? "Result not confirmed"
                : desk.freshness !== "Current"
                  ? desk.freshness
                  : "Action needs attention"}
            </b>
            <span>
              {localError ||
                "The desk is refreshing its current operation. Your work stays in place."}
            </span>
            {desk.uncertain && !showControls && !localRecovery && (
              <button disabled={desk.busy} onClick={desk.resolve}>
                Resolve original request
              </button>
            )}
            {snapshot.run.replacementRunId && (
              <button
                onClick={() =>
                  desk.rejoin().catch((e) => desk.setError(e.message))
                }
              >
                Join replacement run
              </button>
            )}
          </div>
        )}
        <main className={screen === "gate" ? "operational-main gate-main" : "operational-main"}>
          <div className="page-heading">
            <div>
              {screen === "home" && <div className="eyebrow">
                {flight?.departureStation ?? station} · DEPARTURE STATION
              </div>}
              <h1>
                {screen === "home"
                  ? "Home"
                  : screen === "lobby"
                    ? "Lobby"
                    : "Gate"}
              </h1>
              {screen === "home" && <p>Find a dated flight or reservation, then keep the work in context.</p>}
            </div>
            <div className="page-tools">
              {badge(readonly ? "Observer · read only" : desk.freshness)}
              {screen === "gate" && (
                <button
                  className="scanner-focus"
                  aria-label="Focus scanner"
                  title="Focus scanner"
                  onClick={() =>
                    (() => { setGateTab("Boarding"); requestAnimationFrame(() => document.getElementById("boarding-scanner")?.focus()); })()
                  }
                >
                  <ScanLine size={14} /><span>Focus scanner</span>
                </button>
              )}
              {screen !== "home" && (
                <button className="find-record" aria-label="Find another record" title="Find another record" onClick={() => navigate("home")}>
                  <Search size={14} /><span>Find another record</span>
                </button>
              )}
            </div>
          </div>
          {screen === "home" ? (
            <HomeScreen key={snapshot.runId} desk={desk} openPnr={openPnr}
              openFlight={(id, mode) => { if (mode === "lobby") { setPnr(""); setActive(""); setSelected([]); } openFlight(id, mode); }}
              recent={recent} pnr={pnr} cache={homeCache} />
          ) : screen === "lobby" && !pnr ? (
            <section className="sheet reservation-picker">
              <div className="sheet-heading"><h2>Choose a reservation · {flight?.displayFlight}</h2></div>
              <div className="table-scroll"><table><thead><tr><th>PNR</th><th>Travellers</th><th>Open</th></tr></thead><tbody>
                {state!.reservations.filter(r => legs.some(l => r.passengerIds.includes(l.passengerId))).map(r => <tr key={r.id}>
                  <td className="mono">{r.locator}</td><td>{r.passengerIds.map(id => fullName(state!.passengers.find(p => p.id === id))).join(" · ")}</td>
                  <td><button onClick={() => openPnr(r.id)}>Open PNR</button></td>
                </tr>)}
              </tbody></table></div>
            </section>
          ) : screen === "gate" ? (
            <>
              <div className="metrics compact-metrics" aria-label="Flight progress">
                <div><strong>{legs.filter(l => l.accepted).length} / {legs.length}</strong><span>Accepted</span></div>
                <div><strong>{legs.filter(l => l.boarded).length}</strong><span>Boarded</span></div>
                <div><strong>{legs.filter(l => l.accepted && !l.boarded).length}</strong><span>Remaining</span></div>
                <div><strong>{bags.filter(b => b.loaded).length} / {bags.length}</strong><span>Bags loaded</span></div>
              </div>
              <TaskTabs id="gate-work" label="Gate tasks" items={["Boarding", "Manifest", "Closeout"]} value={gateTab} onChange={changeGateTab} />
              <TaskPanel id="gate-work" items={["Boarding", "Manifest", "Closeout"]} value={gateTab}>
                <div className="desk-grid gate-layout" data-view={gateTab}>
                  <aside className="inspector gate-inspector" hidden={gateTab !== "Boarding"}>
                    <Gate desk={desk} flight={flight!} active={active} disabled={criticalDisabled} observer={readonly}
                      scanner={scanner} boardingActive={scannerBoardingActive} />
                  </aside>
                  <section className="sheet gate-manifest" hidden={gateTab === "Closeout"}>
                    <div className="sheet-heading"><h2>Flight manifest</h2><span>{legs.length} synthetic travellers</span></div>
                    <Roster key={flight!.id} cache={rosterCache} scope={`gate:${flight!.id}`} state={state!} legs={legs} selected={selected} setSelected={setSelected} activeId={gateActiveId}
                      setActive={id => { setGateActive(id); changeGateTab("Boarding"); }} gate />
                  </section>
                  <section className="sheet closeout-panel" hidden={gateTab !== "Closeout"}>
                    <Reconcile desk={desk} flight={flight!} disabled={criticalDisabled} select={id => { setGateActive(id); changeGateTab("Boarding"); requestAnimationFrame(() => document.getElementById("boarding-scanner")?.focus()); }} />
                  </section>
                </div>
              </TaskPanel>
            </>
          ) : (
            <div className="desk-grid lobby-layout">
              <section className="sheet">
                <div className="sheet-heading"><h2>{pnr?.locator} · {pnr?.passengerIds.length} travellers</h2><span>{selected.length} selected for check-in</span></div>
                <TaskTabs id="reservation" label="Reservation sections" items={["Overview", "Seats", "Bags", "History"]} value={tab} onChange={changeTab} />
                {tab !== "Overview" && <div className="traveller-selector" aria-label="Active traveller selection">
                  {legs.filter(l => pnr?.passengerIds.includes(l.passengerId)).map(l => <button key={l.id} aria-pressed={activeId === l.id} onClick={() => setActive(l.id)}>
                    {fullName(state!.passengers.find(p => p.id === l.passengerId))}<code>{l.seat ?? "Seat required"}</code>
                  </button>)}
                </div>}
                <TaskPanel id="reservation" items={["Overview", "Seats", "Bags", "History"]} value={tab}>
                  {tab === "Overview" && <>
                    <Roster key={pnr!.id} cache={rosterCache} scope={`lobby:${pnr!.id}`} state={state!} legs={legs.filter(l => pnr?.passengerIds.includes(l.passengerId))} selected={selected}
                      setSelected={setSelected} activeId={activeId} setActive={setActive} gate={false} />
                    <div className="party-actions">
                      <button className="primary" disabled={criticalDisabled || selected.length === 0} onClick={checkIn}>
                        Check in {selected.length} selected {selected.length === 1 ? "traveller" : "travellers"}
                      </button>
                      <span>One result per person. Accepted travellers leave the selection.</span>
                    </div>
                    <ActionFeedback desk={desk} commands={["checkIn"]} targetIds={legs.filter(leg => pnr?.passengerIds.includes(leg.passengerId)).map(leg => leg.id)} showReceipt={false} />
                    {partyResults.length > 0 && <div className="party-results" aria-label="Party check-in results" role="status">
                      {partyResults.map(r => <div key={r.passengerLegId} data-passenger-leg-id={r.passengerLegId} data-operation-id={r.operationId}>
                        {badge(r.status)}<strong>{r.name}</strong><span>{r.message}</span>
                      </div>)}
                    </div>}
                  </>}
                  {tab === "Seats" && <Seats key={activeId} desk={desk} active={active} activePerson={activePerson} flight={flight!} disabled={criticalDisabled} />}
                  {tab === "Bags" && <Bags key={activeId} desk={desk} active={active} activePerson={activePerson} disabled={criticalDisabled} />}
                  {tab === "History" && <History desk={desk} reservation={pnr} flight={flight} />}
                </TaskPanel>
              </section>
              <aside className="inspector traveller-inspector">
                      <div className="sheet-heading">
                        <h2>Active traveller</h2>
                        {active?.seat && <code>{active.seat}</code>}
                      </div>
                      {active ? (
                        <div className="inspector-body">
                          <div className="eyebrow">
                            {pnr?.locator} · {flight?.displayFlight}
                          </div>
                          <h3>{fullName(activePerson)}</h3>
                          {badge(status(active))}
                          <dl>
                            <div>
                              <dt>Cabin</dt>
                              <dd>
                                {
                                  state!.coupons.find(
                                    (c) => c.id === active.couponId,
                                  )?.cabin
                                }
                              </dd>
                            </div>
                            <div>
                              <dt>Seat</dt>
                              <dd>{active.seat ?? "Not assigned"}</dd>
                            </div>
                            <div>
                              <dt>Acceptance</dt>
                              <dd>
                                {active.accepted ? "Accepted" : "Not accepted"}
                              </dd>
                            </div>
                            <div>
                              <dt>Boarding</dt>
                              <dd>
                                {active.boarded ? "Boarded" : "Not boarded"}
                              </dd>
                            </div>
                          </dl>
                          {!active.seat && (
                            <button onClick={() => changeTab("Seats")}>
                              Choose a seat <ChevronRight size={14} />
                            </button>
                          )}
                          {active.hold && (
                            <>
                              <p className="hold-copy">{active.hold.reason}</p>
                              <button
                                ref={holdButton}
                                disabled={criticalDisabled}
                                onClick={() => setHoldDialog(true)}
                              >
                                Resolve review hold
                              </button>
                            </>
                          )}
                          <Documents
                            desk={desk}
                            active={active}
                            disabled={criticalDisabled}
                          />
                        </div>
                      ) : (
                        <div className="empty">
                          Choose a traveller to see their actions.
                        </div>
                      )}
              </aside>
            </div>
          )}
        </main>
        <footer>
          Lab Air · Synthetic passenger records · Virtual devices{" "}
          <span>
            {snapshot.run.kind === "staff"
              ? "Staff lab"
              : "Private visitor demo"}{" "}
            · {role.replaceAll("-", " ")}
          </span>
        </footer>
      </div>
      {showControls && (
        <Controls
          changeAccess={() => {
            setControls(false);
            navigate("access");
          }}
          desk={desk}
          role={role}
          flight={flight}
          close={() => setControls(false)}
        />
      )}
      {holdDialog && (
        <dialog
          ref={dialog}
          aria-label="Resolve review hold"
          onCancel={() => {
            setHoldDialog(false);
            setReason("");
            restoreHoldFocus();
          }}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!active) return;
              const r = await desk.command(
                "resolveHold",
                { passengerLegId: active.id, reason: reason.trim() },
                { passengerLegRevision: active.revision },
              );
              if (r?.outcome.status === "committed") {
                dialog.current?.close();
                setHoldDialog(false);
                setReason("");
                restoreHoldFocus();
              }
            }}
          >
            <div className="sheet-heading">
              <h2>Resolve review hold</h2>
              <button
                type="button"
                aria-label="Close hold dialog"
                onClick={() => {
                  dialog.current?.close();
                  setHoldDialog(false);
                  restoreHoldFocus();
                }}
              >
                <X size={16} />
              </button>
            </div>
            <div className="dialog-body">
              <h3>{fullName(activePerson)}</h3>
              <p>
                This clears a synthetic review hold. Record the reason for the
                next desk.
              </p>
              <label>
                Resolution reason
                <textarea
                  autoFocus
                  required
                  minLength={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <ActionFeedback desk={desk} commands={["resolveHold"]} targetId={active?.id} />
              <button
                className="primary"
                disabled={criticalDisabled || reason.trim().length < 3}
              >
                Resolve hold
              </button>
            </div>
          </form>
        </dialog>
      )}
    </div>
  );
}
