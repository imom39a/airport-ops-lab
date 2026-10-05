import { useEffect, useRef, useState } from "react";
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
} from "lucide-react";
import { useDesk } from "./api";
import { usePlatform } from "./platform-api";
import { TrainingOverlay } from "./TrainingOverlay";
import { WorkspaceAdmin } from "./WorkspaceAdmin";
import { fullName, status, time, badge } from "./presentation";
import { reconcilePartyReceipt, type PartyResult } from "./operation-feedback";
import { Entry } from "./Entry";
import { FlightHeader } from "./FlightHeader";
import { HomeScreen } from "./HomeScreen";
import { Roster, Seats, Documents, Bags, History } from "./PassengerWorkspace";
import { Gate, Reconcile } from "./GateWorkspace";
import { Controls } from "./RunControls";

export function App() {
  const desk = useDesk();
  const platform = usePlatform(desk);
  const [importedPending, setImportedPending] = useState(false);
  const { snapshot, session } = desk;
  const [screen, setScreen] = useState("home"),
    [tab, setTab] = useState("Overview"),
    [flightId, setFlight] = useState(""),
    [pnrId, setPnr] = useState(""),
    [activeId, setActive] = useState(""),
    [selected, setSelected] = useState<string[]>([]),
    [recent, setRecent] = useState<string[]>([]),
    [showControls, setControls] = useState(false),
    [holdDialog, setHoldDialog] = useState(false),
    [reason, setReason] = useState(""),
    [partyResults, setPartyResults] = useState<PartyResult[]>([]),
    [partyRun, setPartyRun] = useState("");
  const holdButton = useRef<HTMLButtonElement>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const previousRun = useRef("");
  useEffect(() => {
    if (snapshot && previousRun.current !== snapshot.runId) {
      previousRun.current = snapshot.runId;
      setFlight(snapshot.state.flights[0]?.id ?? "");
      setPnr("");
      setActive("");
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
    (p) => p.id === activeId && p.flightLegId === flight?.id,
  );
  const activePerson = state?.passengers.find(
    (p) => p.id === active?.passengerId,
  );
  const role =
    session?.memberships.find((m) => m.runId === snapshot?.runId)?.role ??
    (snapshot?.run.kind === "visitor" ? "visitor-agent" : "");
  const readonly = role === "observer";
  const station =
    desk.workstation?.station ?? flight?.departureStation ?? "JFK";
  const stationZone = state?.stations.find((s) => s.code === station)?.timeZone;
  const criticalDisabled =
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
  const openPnr = (id: string) => {
    if (!state) return;
    const p = state.reservations.find((p) => p.id === id)!;
    const legs = state.passengerLegs.filter((l) =>
      p.passengerIds.includes(l.passengerId),
    );
    setPnr(id);
    setSelected(
      legs
        .map((l) => l.id)
        .filter(
          (id) =>
            !partyResults.some(
              (row) => row.passengerLegId === id && row.status === "Completed",
            ),
        ),
    );
    setActive(legs[0]?.id ?? "");
    if (legs[0]) setFlight(legs[0].flightLegId);
    setRecent((ids) => [id, ...ids.filter((x) => x !== id)].slice(0, 5));
    setScreen("lobby");
    setTab("Overview");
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
  const openFlight = (id: string, mode: string) => {
    if (id !== flight?.id) {
      setActive("");
      setPnr("");
      setSelected([]);
      setPartyResults([]);
      setTab("Overview");
    }
    setFlight(id);
    setScreen(mode);
    if (mode === "gate" && !readonly)
      desk
        .register(
          "gate",
          state?.flights.find((f) => f.id === id)?.departureStation ?? "JFK",
        )
        .catch((e) => desk.setError(e.message));
    else if (mode === "lobby") {
      const p = state?.passengerLegs.find((p) => p.flightLegId === id);
      if (p)
        openPnr(
          state!.passengers.find((x) => x.id === p.passengerId)!.reservationId,
        );
    }
  };
  const restoreHoldFocus = () =>
    setTimeout(
      () =>
        (
          holdButton.current ?? document.getElementById(`traveller-${activeId}`)
        )?.focus(),
      0,
    );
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
        onReturn={() => setScreen(snapshot ? "home" : "access")}
        onStarted={() => setScreen("home")}
      />
    );
  if (!snapshot || screen === "access")
    return (
      <Entry
        desk={desk}
        onWorkspaces={() => setScreen("workspaces")}
        onReturn={snapshot ? () => setScreen("home") : undefined}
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
          <b>AIRLINE OPS LAB</b>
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
        </div>
      </header>
      <nav className="rail" aria-label="Workspaces">
        {[
          { id: "home", label: "Home", Icon: Home },
          { id: "lobby", label: "Lobby", Icon: Users },
          { id: "gate", label: "Gate", Icon: ScanLine },
        ].map(({ id, label, Icon }) => (
          <button
            key={id}
            className={screen === id ? "active" : ""}
            onClick={() =>
              id === "home"
                ? setScreen(id)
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
        <button onClick={() => setScreen("workspaces")}>
          <SlidersHorizontal size={21} />
          <span>Workspaces</span>
        </button>
        <div className="rail-bottom">
          {station}
          <br />
          <span>LAB</span>
        </div>
      </nav>
      <div className="workarea">
        <div className="mobile-simulation" aria-label="Simulation clock state">
          Simulation ·{" "}
          {snapshot.clock.state === "paused" ? "Paused" : "Running"} ·{" "}
          {snapshot.clock.speed}×
        </div>
        {runContext}
        {desk.runContext?.training && (
          <TrainingOverlay
            key={snapshot.runId}
            desk={desk}
            flight={flight}
            onPending={setImportedPending}
          />
        )}
        <FlightHeader flight={flight} pnr={pnr} state={state!} />
        {(desk.error ||
          desk.uncertain ||
          desk.freshness !== "Current" ||
          snapshot.run.status !== "active") && (
          <div className="notice" role="status">
            <b>
              {desk.uncertain
                ? "Result not confirmed"
                : desk.freshness !== "Current"
                  ? desk.freshness
                  : "Action needs attention"}
            </b>
            <span>
              {desk.error ||
                "The desk is refreshing its current operation. Your work stays in place."}
            </span>
            {desk.uncertain && (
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
        <main>
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                {flight?.departureStation ?? station} · DEPARTURE STATION
              </div>
              <h1>
                {screen === "home"
                  ? "Home"
                  : screen === "lobby"
                    ? "Lobby · reservation servicing"
                    : "Gate · departure workspace"}
              </h1>
              <p>
                {screen === "home"
                  ? "Find a dated flight or reservation, then keep the work in context."
                  : screen === "lobby"
                    ? "Select your travellers. Every action names the person it serves."
                    : "Prepare the gate, record each scan, and reconcile the departure."}
              </p>
            </div>
            <div className="page-tools">
              {badge(readonly ? "Observer · read only" : desk.freshness)}
              {screen === "gate" && (
                <button
                  onClick={() =>
                    document.getElementById("boarding-scanner")?.focus()
                  }
                >
                  Focus scanner
                </button>
              )}
              {screen !== "home" && (
                <button onClick={() => setScreen("home")}>
                  <Search size={14} /> Find another record
                </button>
              )}
            </div>
          </div>
          {screen === "home" ? (
            <HomeScreen
              key={snapshot.runId}
              desk={desk}
              openPnr={openPnr}
              openFlight={openFlight}
              recent={recent}
              pnr={pnr}
            />
          ) : (
            <>
              <div className="metrics">
                {[
                  ["Booked", legs.length],
                  ["Accepted", legs.filter((p) => p.accepted).length],
                  ["Boarded", legs.filter((p) => p.boarded).length],
                  ["Bags accepted", bags.length],
                  [
                    "Seats assigned",
                    `${legs.filter((p) => p.seat).length}/${state!.layouts.find((l) => l.id === flight?.layoutId)?.capacity ?? 0}`,
                  ],
                ].map(([label, value]) => (
                  <div key={label}>
                    <strong>{value}</strong>
                    <span>{label}</span>
                  </div>
                ))}
              </div>
              <div className="desk-grid">
                <section className="sheet">
                  <div className="sheet-heading">
                    <h2>
                      {screen === "gate"
                        ? "Flight manifest"
                        : `${pnr?.locator ?? "Reservation"} · ${pnr?.passengerIds.length ?? 0} travellers`}
                    </h2>
                    <span>
                      {screen === "gate"
                        ? `${legs.length} synthetic travellers`
                        : "Selections stay in view on updates"}
                    </span>
                  </div>
                  {screen === "lobby" && (
                    <div
                      className="tabs"
                      role="tablist"
                      aria-label="Reservation sections"
                    >
                      {["Overview", "Seats", "Bags", "History"].map((t) => (
                        <button
                          key={t}
                          role="tab"
                          aria-selected={tab === t}
                          className={tab === t ? "active" : ""}
                          onClick={() => setTab(t)}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  )}
                  <Roster
                    state={state!}
                    legs={
                      screen === "gate"
                        ? legs
                        : legs.filter((p) =>
                            pnr?.passengerIds.includes(p.passengerId),
                          )
                    }
                    selected={selected}
                    setSelected={setSelected}
                    activeId={activeId}
                    setActive={setActive}
                    gate={screen === "gate"}
                  />
                  {screen === "lobby" && (
                    <div className="party-actions">
                      <button
                        className="primary"
                        disabled={criticalDisabled || selected.length === 0}
                        onClick={checkIn}
                      >
                        Check in {selected.length} selected{" "}
                        {selected.length === 1 ? "traveller" : "travellers"}
                      </button>
                      <span>
                        One result per person. Accepted travellers leave the
                        selection.
                      </span>
                    </div>
                  )}
                  {partyResults.length > 0 && (
                    <div
                      className="party-results"
                      aria-label="Party check-in results"
                    >
                      {partyResults.map((r) => (
                        <div
                          key={r.passengerLegId}
                          data-passenger-leg-id={r.passengerLegId}
                          data-operation-id={r.operationId}
                        >
                          {badge(r.status)}
                          <strong>{r.name}</strong>
                          <span>{r.message}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {screen === "lobby" && tab === "Seats" && (
                    <Seats
                      desk={desk}
                      active={active}
                      activePerson={activePerson}
                      flight={flight!}
                      disabled={criticalDisabled}
                    />
                  )}
                  {screen === "lobby" && tab === "Bags" && (
                    <Bags
                      desk={desk}
                      active={active}
                      activePerson={activePerson}
                      disabled={criticalDisabled}
                    />
                  )}
                  {screen === "lobby" && tab === "History" && (
                    <History desk={desk} reservation={pnr} flight={flight} />
                  )}
                  {screen === "gate" && (
                    <Reconcile
                      desk={desk}
                      flight={flight!}
                      disabled={criticalDisabled}
                      select={setActive}
                    />
                  )}
                </section>
                <aside className="inspector">
                  {screen === "gate" ? (
                    <Gate
                      desk={desk}
                      flight={flight!}
                      active={active}
                      disabled={criticalDisabled}
                      observer={readonly}
                    />
                  ) : (
                    <>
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
                            <button onClick={() => setTab("Seats")}>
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
                    </>
                  )}
                </aside>
              </div>
            </>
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
            setScreen("access");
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
              <button
                className="primary"
                disabled={desk.busy || reason.trim().length < 3}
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
