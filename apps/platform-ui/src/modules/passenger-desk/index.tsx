import { hasOperatingDeskRole } from "../../runtime";
import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { flightWorkLimit } from "@airline/operational-client";
import { Button, Disclosure, Notice, Panel, Spinner, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger, useDeveloperMode } from "@airline/ui";
import { roleLabels } from "../../runtime/operating-role";
import { DeskRedirect } from "../../platform/DeskRedirect";
import { useModuleContext } from "../../platform/module-context";
import { passengerIntent } from "./intent";
import { Roster } from "./Roster";
import { PartyCheckIn } from "./PartyCheckIn";
import { Seats } from "./Seats";
import { HoldResolution } from "./HoldResolution";
import { Documents } from "./Documents";
import { Bags } from "./Bags";
import { History } from "./History";
import { TravellerSelect } from "./TravellerSelect";
import styles from "./PassengerDesk.module.css";
import { RecordBand } from "../../platform/RecordBand";
import { countdown } from "../../platform/countdown";
import { Activity } from "../../runtime/Activity";

export default function PassengerDesk() {
  const { runtime, workspace, transport } = useModuleContext(), navigate = useNavigate(), destination = useParams()["*"];
  const [parameters] = useSearchParams(), runId = parameters.get("runId"), passengerLegId = parameters.get("passengerLegId");
  const frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot), developer = useDeveloperMode();
  const subscribeSelection = useCallback((listener: () => void) => runtime.selection.subscribe(listener), [runtime]);
  const readSelection = useCallback(() => runtime.selection.snapshot(), [runtime]);
  const selection = useSyncExternalStore(subscribeSelection, readSelection), [problem, setProblem] = useState<string | null>(null), [othersChanged, setOthersChanged] = useState(false);
  useEffect(() => () => runtime.retireResources("passenger-desk"), [runtime]);
  useEffect(() => {
    const resource = runtime.resource("passenger-desk"), lease = resource.capture();
    setProblem(null);
    void runtime.refreshRuns().then(async () => {
      if (!lease.isCurrent() || !runId) return;
      const current = runtime.snapshot();
      if (!current.runs.some(run => run.runId === runId)) { setProblem("This exact operating run is unavailable in the current workspace."); return; }
      if (current.phase !== "ready" || current.view?.snapshot.runId !== runId) await runtime.attach(runId);
    }).catch(failure => { if (lease.isCurrent()) setProblem(failure instanceof Error ? failure.message : "Operating access could not be confirmed."); }).finally(() => resource.dispose());
    return () => resource.dispose();
  }, [runtime, runId]);
  const snapshot = frame.phase === "ready" && frame.view?.snapshot.runId === runId && !problem ? frame.view.snapshot : null;
  const parts = (destination ?? "").split("/"), [kind, id, task] = parts;
  const exactTask = parts.length === 3 && (task === "overview" || task === "seats" || task === "bags" || task === "history");
  const reservation = kind === "reservations" && exactTask ? snapshot?.state.reservations.find(row => row.id === id) : undefined;
  const candidateFlight = kind === "flights" && exactTask ? snapshot?.state.flights.find(row => row.id === id) : undefined;
  const requestedLeg = passengerLegId ? snapshot?.state.passengerLegs.find(row => row.id === passengerLegId && row.flightLegId === candidateFlight?.id) : undefined;
  const requestedFlight = candidateFlight && (!passengerLegId || requestedLeg) ? candidateFlight : undefined;
  useLayoutEffect(() => {
    if (!snapshot || snapshot.run.status !== "active") return;
    const selected = runtime.selection.snapshot();
    if (reservation) {
      if (selected.reservationId !== reservation.id) runtime.selection.selectReservation(snapshot, reservation.id);
      else runtime.selection.setTask("lobby");
    } else if (requestedFlight) {
      if (selected.flightId !== requestedFlight.id) runtime.selection.selectFlight(snapshot, requestedFlight.id, "lobby");
      else runtime.selection.setTask("lobby");
      if (requestedLeg) runtime.selection.setParty([], requestedLeg.id);
    }
  }, [runtime, snapshot?.runId, reservation?.id, requestedFlight?.id, requestedLeg?.id]);
  const flight = requestedFlight ?? (reservation && selection.reservationId === reservation.id ? snapshot?.state.flights.find(row => row.id === selection.flightId) : undefined);
  useEffect(() => {
    if (!snapshot || !flight || snapshot.run.status !== "active" || frame.context?.runRole === "observer") return;
    const resource = runtime.resource("passenger-desk"), lease = resource.capture();
    void runtime.register("lobby", flight.departureStation).catch(failure => { if (lease.isCurrent()) setProblem(failure instanceof Error ? failure.message : "This desk could not be registered for Lobby work."); }).finally(() => resource.dispose());
    return () => resource.dispose();
  }, [runtime, snapshot?.runId, snapshot?.run.status, flight?.id, flight?.departureStation, frame.context?.runRole]);
  const legs = snapshot?.state.passengerLegs.filter(leg => leg.flightLegId === flight?.id && (!reservation || reservation.passengerIds.includes(leg.passengerId))) ?? [];
  const active = legs.find(leg => leg.id === selection.activeLegId), person = snapshot?.state.passengers.find(row => row.id === active?.passengerId);
  const local = snapshot && snapshot.run.status === "active" && flight ? passengerIntent(runtime, snapshot.runId, flight.id, reservation?.id ?? null) : null;
  const taskPath = reservation ? `reservations/${encodeURIComponent(reservation.id)}` : flight ? `flights/${encodeURIComponent(flight.id)}` : "";
  const selected = legs.filter(leg => selection.selectedLegIds.includes(leg.id));
  const canOperate = !!frame.context && hasOperatingDeskRole(frame.context.runRole, transport.realm) && (!("canOperate" in frame.context) || frame.context.canOperate !== false) && frame.workstation?.mode === "lobby" && frame.workstation.station === flight?.departureStation && frame.connection === "Current" && !!flight && !flightWorkLimit(flight);
  const canCheckIn = canOperate && (workspace.capabilities === undefined || workspace.capabilities.includes("acceptance.checkIn"));
  const zone = snapshot?.state.stations.find(station => station.code === flight?.departureStation)?.timeZone ?? "UTC";
  const clock = (instant: number) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(instant));
  const layout = snapshot?.state.layouts.find(candidate => candidate.id === flight?.layoutId), limit = flight ? flightWorkLimit(flight) : null;
  const stationName = (code: string) => snapshot?.state.stations.find(station => station.code === code)?.name;
  const now = snapshot ? Date.parse(snapshot.clock.simulationTime) : 0, checkInCloses = flight ? Date.parse(flight.estimatedDeparture) - 30 * 60_000 : 0;
  const checkedIn = legs.filter(leg => leg.accepted).length, holds = legs.filter(leg => leg.hold).length;
  // A tab carries a count when it blocks check-in for a selected passenger.
  const seatBlockers = selected.filter(leg => !leg.accepted && !leg.seat).length;
  const searchPath = `/workspaces/${encodeURIComponent(workspace.id)}/home${runId ? `?${new URLSearchParams({ runId })}` : ""}`;
  const landingReady = workspace.modules.some(module => module.id === "home" && module.status === "ready");
  // Lobby with nothing open is the Lobby landing. It is never a dead end.
  if (!destination && landingReady) return <DeskRedirect desk="lobby" to={searchPath} />;
  const goSearch = () => { runtime.selection.setTask("home"); navigate(searchPath); };
  // The blocker's own action: show that passenger and open their hold resolution.
  const openHold = (passengerLegId: string) => {
    runtime.selection.setParty(runtime.selection.snapshot().selectedLegIds, passengerLegId);
    window.setTimeout(() => document.getElementById(`hold-trigger-${passengerLegId}`)?.click(), 0);
  };
  const goSeats = (passengerLegId?: string) => { if (!snapshot) return; if (passengerLegId) runtime.selection.setParty(runtime.selection.snapshot().selectedLegIds, passengerLegId); navigate(`/workspaces/${encodeURIComponent(workspace.id)}/passenger-desk/${taskPath}/seats?${new URLSearchParams({ runId: snapshot.runId })}`); };
  return <section className={styles.desk}><h1 className="sr-only">Lobby</h1>
    {problem && <Notice tone="danger" title={developer ? "Operating run unavailable" : "Operation unavailable"}>{problem}</Notice>}
    {frame.phase === "loading" && <Spinner label="Opening this record" />}
    {frame.phase === "blocked" && <Notice tone="danger" title="Operating access unavailable">{frame.message ?? (developer ? "Current run access could not be confirmed." : "Your access to this operation could not be confirmed.")}</Notice>}
    {!runId || snapshot && (!flight || !legs.length) ? <Notice title="This record is not open" action={<Button variant="secondary" onClick={goSearch}>Back to search</Button>}>Return to search and open the flight or reservation again.</Notice> : null}
    {snapshot?.run.status === "replaced" && <Notice title={developer ? "Run replaced" : "This operation was replaced"} action={<Button variant="secondary" onClick={goSearch}>Back to search</Button>}>{developer ? "Return to search to join its exact replacement explicitly." : "Return to search to continue in the current operation."}</Notice>}
    {snapshot && flight && local && legs.length > 0 && snapshot.run.status === "active" && <>
      <div className={styles.contexts}>{developer && <Panel className={styles.context} title="Operating context" aria-label="Operating context"><div className={styles.facts}><span>{workspace.name} · {workspace.mode}</span><span>{frame.context?.runRole === "observer" ? "Read only" : frame.context ? roleLabels[frame.context.runRole] : ""}</span><span>{snapshot.runId.slice(0, 8)}</span><span>{flight.displayFlight} · {flight.departureStation} → {flight.arrivalStation} · {flight.departureLocalDate ?? flight.originDate}</span><span>Gate {flight.gate}</span><span>{snapshot.clock.state === "paused" ? "Paused" : "Running"} · {snapshot.clock.speed}× simulation</span><StatusBadge tone={frame.connection === "Current" ? "success" : "warning"}>{frame.connection}</StatusBadge></div></Panel>}
      <RecordBand label="Flight and reservation context" identity={reservation ? { caption: "PNR", value: reservation.locator, detail: `${legs.length} ${legs.length === 1 ? "passenger" : "passengers"} · ${flight.displayFlight}` } : { caption: "Flight", value: flight.displayFlight, detail: `${legs.length} ${legs.length === 1 ? "passenger" : "passengers"}` }}
        route={{ from: flight.departureStation, fromName: stationName(flight.departureStation), to: flight.arrivalStation, toName: stationName(flight.arrivalStation) }}
        when={{ date: new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date((flight.departureLocalDate ?? flight.originDate) + "T12:00:00Z")), departs: clock(Date.parse(flight.estimatedDeparture)), gate: flight.gate }}
        state={{ caption: "Check-in", label: `${checkedIn} of ${legs.length} checked in`, tone: checkedIn === legs.length ? "active" : "neutral" }}
        countdown={now < checkInCloses ? { caption: "Check-in closes", value: countdown(now, checkInCloses) } : { caption: "Check-in closed", value: `at ${clock(checkInCloses)}` }}
        counts={[{ value: String(snapshot.state.bags.filter(bag => legs.some(leg => leg.id === bag.passengerLegId)).length), label: "Bags", changed: othersChanged }, { value: String(holds), label: "Holds", alert: holds > 0, changed: othersChanged }]}
        alerts={<>{holds > 0 && <StatusBadge tone="warning">{holds} review {holds === 1 ? "hold" : "holds"}</StatusBadge>}{!developer && frame.context?.runRole === "observer" && <StatusBadge>Read only</StatusBadge>}{!developer && frame.connection !== "Current" && <StatusBadge tone="warning">Reconnecting</StatusBadge>}<Button variant="secondary" onClick={goSearch}>Back to search</Button></>}>
        {limit && <p className={styles.limit}>{limit}</p>}
        <Disclosure summary={<>Flight details</>}><dl className={styles.flightFacts}><div><dt>Flight</dt><dd>{flight.displayFlight} · {flight.departureLocalDate ?? flight.originDate}</dd></div><div><dt>Aircraft</dt><dd>{flight.aircraftId}</dd></div><div><dt>Capacity</dt><dd>{layout ? `${layout.capacity} seats` : "Unavailable"}</dd></div><div><dt>Check-in / bags close</dt><dd>{clock(checkInCloses)}</dd></div><div><dt>Boarding</dt><dd>{clock(checkInCloses)}–{clock(Date.parse(flight.estimatedDeparture) - 5 * 60_000)}</dd></div></dl></Disclosure>
        <Activity runId={snapshot.runId} flightId={flight.id} reservationId={reservation?.id} sequence={frame.view?.appliedSequence ?? 0} zone={zone} moduleId="passenger-desk" onOthers={setOthersChanged} />
      </RecordBand></div>
      <div className={styles.grid}><Panel className={styles.service} title={`${reservation?.locator ?? flight.displayFlight} · ${legs.length} ${legs.length === 1 ? "passenger" : "passengers"}`} description={`${selected.length} selected`}>
        <Tabs value={task} onValueChange={value => navigate(`/workspaces/${encodeURIComponent(workspace.id)}/passenger-desk/${taskPath}/${value}?${new URLSearchParams({ runId: snapshot.runId })}`)}><TabsList aria-label={reservation ? "Reservation sections" : "Flight sections"}><TabsTrigger value="overview">Overview</TabsTrigger><TabsTrigger value="seats">Seats{seatBlockers > 0 && <span className={styles.tabCount} aria-hidden="true" title={`${seatBlockers} selected ${seatBlockers === 1 ? "passenger needs" : "passengers need"} a seat`}>{seatBlockers}</span>}</TabsTrigger><TabsTrigger value="bags">Bags</TabsTrigger><TabsTrigger value="history">History</TabsTrigger></TabsList><TabsContent value="overview"><Roster state={snapshot.state} legs={legs} selection={selection} controller={runtime.selection} intent={local} chooseSeat={goSeats} /><PartyCheckIn state={snapshot.state} legs={legs} selection={selection} intent={local} canCheckIn={canCheckIn} chooseSeat={goSeats} resolveHold={openHold} party={!!reservation} canOperate={canOperate} addBags={() => navigate(`/workspaces/${encodeURIComponent(workspace.id)}/passenger-desk/${taskPath}/bags?${new URLSearchParams({ runId: snapshot.runId })}`)} /></TabsContent><TabsContent value="seats"><Seats state={snapshot.state} flight={flight} legs={legs} selection={selection} intent={local} canOperate={canOperate} /></TabsContent><TabsContent value="bags"><TravellerSelect id="bag-traveller" label="Bag passenger" state={snapshot.state} legs={legs} selection={selection} controller={runtime.selection} />{active && person ? <Bags key={active.id} state={snapshot.state} leg={active} name={`${person.givenName} ${person.familyName}`} intent={local} canOperate={canOperate} /> : <Notice title="No passenger selected">Select a passenger to see their bags.</Notice>}</TabsContent><TabsContent value="history"><TravellerSelect id="history-traveller" label="History passenger" state={snapshot.state} legs={legs} selection={selection} controller={runtime.selection} />{reservation ? <History key={`${snapshot.runId}:${reservation.id}:${flight.id}`} state={snapshot.state} reservation={reservation} flight={flight} sequence={frame.view?.appliedSequence ?? 0} /> : <Notice title="Open a reservation to see its history">History is kept per reservation. Open the reservation from search.</Notice>}</TabsContent></Tabs>
      </Panel><Panel className={styles.inspector} title="Selected passenger" aria-label="Selected passenger">{active && person ? <><h3>{person.givenName} {person.familyName}</h3><dl className={styles.details}><div><dt>Cabin</dt><dd>{snapshot.state.coupons.find(coupon => coupon.id === active.couponId)?.cabin}</dd></div><div><dt>Seat</dt><dd>{active.seat ?? "Not assigned"}</dd></div><div><dt>Check-in</dt><dd>{active.accepted ? "Checked in" : "Not checked in"}</dd></div><div><dt>Boarding</dt><dd>{active.boarded ? "Boarded" : "Not boarded"}</dd></div></dl><Button variant="secondary" onClick={() => goSeats()}>{active.seat ? "Change seat" : "Choose seat"}</Button>{active.hold && <Notice tone="warning" title="Review hold">{active.hold.reason}</Notice>}<HoldResolution key={active.id} state={snapshot.state} leg={active} name={`${person.givenName} ${person.familyName}`} intent={local} canOperate={canOperate} /><Documents key={`documents:${active.id}`} state={snapshot.state} leg={active} name={`${person.givenName} ${person.familyName}`} canOperate={canOperate} /></> : <p>Select a passenger to see their details.</p>}</Panel></div>
    </>}
  </section>;
}
