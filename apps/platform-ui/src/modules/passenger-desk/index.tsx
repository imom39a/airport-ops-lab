import { hasOperatingDeskRole } from "../../runtime";
import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { flightWorkLimit } from "@airline/operational-client";
import { Button, Notice, Panel, Spinner, StatusBadge, Tabs, TabsContent, TabsList, TabsTrigger } from "@airline/ui";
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

export default function PassengerDesk() {
  const { runtime, workspace, transport } = useModuleContext(), navigate = useNavigate(), destination = useParams()["*"];
  const [parameters] = useSearchParams(), runId = parameters.get("runId"), passengerLegId = parameters.get("passengerLegId");
  const frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  const subscribeSelection = useCallback((listener: () => void) => runtime.selection.subscribe(listener), [runtime]);
  const readSelection = useCallback(() => runtime.selection.snapshot(), [runtime]);
  const selection = useSyncExternalStore(subscribeSelection, readSelection), [problem, setProblem] = useState<string | null>(null);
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
    void runtime.register("lobby", flight.departureStation).catch(failure => { if (lease.isCurrent()) setProblem(failure instanceof Error ? failure.message : "Passenger Desk registration could not be confirmed."); }).finally(() => resource.dispose());
    return () => resource.dispose();
  }, [runtime, snapshot?.runId, snapshot?.run.status, flight?.id, flight?.departureStation, frame.context?.runRole]);
  const legs = snapshot?.state.passengerLegs.filter(leg => leg.flightLegId === flight?.id && (!reservation || reservation.passengerIds.includes(leg.passengerId))) ?? [];
  const active = legs.find(leg => leg.id === selection.activeLegId), person = snapshot?.state.passengers.find(row => row.id === active?.passengerId);
  const local = snapshot && snapshot.run.status === "active" && flight ? passengerIntent(runtime, snapshot.runId, flight.id, reservation?.id ?? null) : null;
  const taskPath = reservation ? `reservations/${encodeURIComponent(reservation.id)}` : flight ? `flights/${encodeURIComponent(flight.id)}` : "";
  const selected = legs.filter(leg => selection.selectedLegIds.includes(leg.id));
  const canOperate = !!frame.context && hasOperatingDeskRole(frame.context.runRole, transport.realm) && (!("canOperate" in frame.context) || frame.context.canOperate !== false) && frame.workstation?.mode === "lobby" && frame.workstation.station === flight?.departureStation && frame.connection === "Current" && !!flight && !flightWorkLimit(flight);
  const canCheckIn = canOperate && (workspace.capabilities === undefined || workspace.capabilities.includes("acceptance.checkIn"));
  return <section className={styles.desk}><div className={styles.heading}><div><h1>Passenger Desk</h1><p>Serve the exact traveller in this synthetic operation.</p></div><Button variant="secondary" onClick={() => { runtime.selection.setTask("home"); navigate(`/workspaces/${workspace.id}/home?${new URLSearchParams({ runId: runId ?? "" })}`); }}>Back to Home</Button></div>
    {problem && <Notice tone="danger" title="Operating run unavailable">{problem}</Notice>}
    {frame.phase === "loading" && <Spinner label="Opening Passenger context" />}
    {frame.phase === "blocked" && <Notice tone="danger" title="Operating access unavailable">{frame.message ?? "Current run access could not be confirmed."}</Notice>}
    {!runId || snapshot && (!flight || !legs.length) ? <Notice title="Selected context unavailable">Open the exact dated flight or reservation from Home. This address cannot choose another traveller or run.</Notice> : null}
    {snapshot?.run.status === "replaced" && <Notice title="Run replaced">Return to Home to join its exact replacement explicitly.</Notice>}
    {snapshot && flight && local && legs.length > 0 && snapshot.run.status === "active" && <>
      <Panel className={styles.context} title="Operating context" aria-label="Operating context"><div className={styles.facts}><span>{workspace.name} · {workspace.mode}</span><span>{frame.context?.runRole === "observer" ? "Read only" : frame.context?.runRole}</span><span>{snapshot.runId.slice(0, 8)}</span><span>{flight.displayFlight} · {flight.departureStation} → {flight.arrivalStation} · {flight.departureLocalDate ?? flight.originDate}</span><span>Gate {flight.gate}</span><span>{snapshot.clock.state === "paused" ? "Paused" : "Running"} · {snapshot.clock.speed}× simulation</span><StatusBadge tone={frame.connection === "Current" ? "success" : "warning"}>{frame.connection}</StatusBadge></div></Panel>
      <div className={styles.grid}><Panel className={styles.service} title={`${reservation?.locator ?? flight.displayFlight} · ${legs.length} travellers`} description={`${selected.length} selected for check-in`}>
        <Tabs value={task} onValueChange={value => navigate(`/workspaces/${encodeURIComponent(workspace.id)}/passenger-desk/${taskPath}/${value}?${new URLSearchParams({ runId: snapshot.runId })}`)}><TabsList aria-label={reservation ? "Reservation sections" : "Flight sections"}><TabsTrigger value="overview">Overview</TabsTrigger><TabsTrigger value="seats">Seats</TabsTrigger><TabsTrigger value="bags">Bags</TabsTrigger><TabsTrigger value="history">History</TabsTrigger></TabsList><TabsContent value="overview"><Roster state={snapshot.state} legs={legs} selection={selection} controller={runtime.selection} intent={local} /><PartyCheckIn state={snapshot.state} legs={legs} selection={selection} intent={local} canCheckIn={canCheckIn} /></TabsContent><TabsContent value="seats"><Seats state={snapshot.state} flight={flight} legs={legs} selection={selection} intent={local} canOperate={canOperate} /></TabsContent><TabsContent value="bags"><TravellerSelect id="bag-traveller" label="Bag traveller" state={snapshot.state} legs={legs} selection={selection} controller={runtime.selection} />{active && person ? <Bags key={active.id} state={snapshot.state} leg={active} name={`${person.givenName} ${person.familyName}`} intent={local} canOperate={canOperate} /> : <Notice title="Exact bag target unavailable">Select a current traveller to inspect their bags.</Notice>}</TabsContent><TabsContent value="history"><TravellerSelect id="history-traveller" label="History traveller" state={snapshot.state} legs={legs} selection={selection} controller={runtime.selection} />{reservation ? <History key={`${snapshot.runId}:${reservation.id}:${flight.id}`} state={snapshot.state} reservation={reservation} flight={flight} sequence={frame.view?.appliedSequence ?? 0} /> : <Notice title="Exact reservation required">Select a current reservation from Home before reading its History.</Notice>}</TabsContent></Tabs>
      </Panel><Panel className={styles.inspector} title="Active traveller" aria-label="Active traveller">{active && person ? <><h3>{person.givenName} {person.familyName}</h3><dl className={styles.details}><div><dt>Cabin</dt><dd>{snapshot.state.coupons.find(coupon => coupon.id === active.couponId)?.cabin}</dd></div><div><dt>Seat</dt><dd>{active.seat ?? "Not assigned"}</dd></div><div><dt>Acceptance</dt><dd>{active.accepted ? "Accepted" : "Not accepted"}</dd></div><div><dt>Boarding</dt><dd>{active.boarded ? "Boarded" : "Not boarded"}</dd></div></dl><Button variant="secondary" onClick={() => navigate(`/workspaces/${encodeURIComponent(workspace.id)}/passenger-desk/${taskPath}/seats?${new URLSearchParams({ runId: snapshot.runId })}`)}>Choose seat</Button>{active.hold && <Notice tone="warning" title="Review hold">{active.hold.reason}</Notice>}<HoldResolution key={active.id} state={snapshot.state} leg={active} name={`${person.givenName} ${person.familyName}`} intent={local} canOperate={canOperate} /><Documents key={`documents:${active.id}`} state={snapshot.state} leg={active} name={`${person.givenName} ${person.familyName}`} canOperate={canOperate} /></> : <p>Select an exact traveller to inspect their facts.</p>}</Panel></div>
    </>}
  </section>;
}
