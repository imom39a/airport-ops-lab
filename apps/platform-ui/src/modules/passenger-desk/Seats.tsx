import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Flight, OperationalState, PassengerLeg, Receipt } from "@airline/contracts";
import { Button, DeveloperOnly, Notice, Panel, StatusBadge, useDeveloperMode } from "@airline/ui";
import { UnconfirmedRequests } from "../../runtime/UnconfirmedRequests";
import { useModuleContext } from "../../platform/module-context";
import type { OriginalRunOperation, OperatingRuntimeController, SelectionState } from "../../runtime";
import { PassengerIntent } from "./intent";
import { TravellerSelect } from "./TravellerSelect";
import styles from "./PassengerDesk.module.css";
import { resultLabel } from "./result-wording";

type Resource = ReturnType<OperatingRuntimeController["resource"]>;

export function Seats({ state, flight, legs, selection, intent, canOperate }: { state: OperationalState; flight: Flight; legs: PassengerLeg[]; selection: SelectionState; intent: PassengerIntent; canOperate: boolean }) {
  const { runtime, originals, workspace } = useModuleContext(), developer = useDeveloperMode(), seatMap = useRef<HTMLDivElement>(null);
  const local = useSyncExternalStore(intent.subscribe, intent.snapshot), records = useSyncExternalStore(originals.subscribe, originals.snapshot);
  const [error, setError] = useState<{ passengerLegId: string; message: string } | null>(null), [resolving, setResolving] = useState<string | null>(null);
  const resources = useRef(new Set<Resource>());
  useEffect(() => () => { for (const resource of resources.current) resource.dispose(); resources.current.clear(); }, [runtime, intent]);
  const active = legs.find(row => row.id === selection.activeLegId), person = state.passengers.find(row => row.id === active?.passengerId);
  const name = person ? `${person.givenName} ${person.familyName}` : "the unavailable passenger";
  const layout = state.layouts.find(row => row.id === flight.layoutId), cabin = state.coupons.find(row => row.id === active?.couponId)?.cabin;
  const draft = local.seats[selection.activeLegId] ?? intent.seatDraft(selection.activeLegId);
  const target = state.seats.find(row => row.flightLegId === flight.id && row.label === draft.chosen);
  const unresolved = records.some(row => row.runId === state.runId && row.workspaceId === workspace.id && row.state !== "terminal");
  const submitting = Object.values(local.seats).some(row => row.busy) || local.busy;
  const original = records.find(row => row.runId === state.runId && row.workspaceId === workspace.id && row.envelope.operationId === draft.feedback?.operationId && row.envelope.command === "assignSeat" && row.envelope.payload.passengerLegId === selection.activeLegId && row.envelope.payload.seat === draft.feedback?.seat);

  // Open the map where this passenger can sit, not on rows of occupied seats.
  const firstFree = layout?.seats.find(position => position.cabin === cabin && state.seats.some(row => row.flightLegId === flight.id && row.label === position.label && !row.passengerLegId))?.label;
  useEffect(() => { seatMap.current?.querySelector("[data-first-free]")?.scrollIntoView({ block: "center" }); }, [selection.activeLegId, layout?.id, cabin]);

  function acquire() {
    const resource = runtime.resource("passenger-desk"); resources.current.add(resource); return resource;
  }
  function dispose(resource: Resource) { resource.dispose(); resources.current.delete(resource); }
  function result(passengerLegId: string, submission: number, receipt: Receipt) {
    intent.seatFeedback(passengerLegId, submission, { operationId: receipt.operationId, status: receipt.outcome.status === "pending" ? "Unconfirmed" : receipt.outcome.status === "committed" ? "Completed" : "Review required", message: receipt.outcome.message });
  }
  async function assign() {
    if (!canOperate || !active || !target || submitting || unresolved || active.boarded || target.passengerLegId || target.cabin !== cabin) return;
    const resource = acquire(), lease = resource.capture();
    if (!lease.isCurrent()) { dispose(resource); return; }
    const passengerLegId = active.id, label = target.label;
    const expected = { passengerLegRevision: active.revision, targetSeatRevision: target.revision };
    let submission = 0, release = () => {};
    setError(null);
    try {
      submission = intent.startSeat(passengerLegId, label);
      release = resource.own(() => intent.finishSeat(passengerLegId, submission));
      const receipt = await runtime.command("assignSeat", { passengerLegId, seat: label }, expected, {
        started: envelope => { if (lease.isCurrent()) intent.seatFeedback(passengerLegId, submission, { operationId: envelope.operationId }); },
        unconfirmed: () => { if (lease.isCurrent()) intent.seatFeedback(passengerLegId, submission, { status: "Unconfirmed", message: "Result not confirmed. Resolve this exact original before another action." }); },
        failed: message => { if (lease.isCurrent()) intent.seatFeedback(passengerLegId, submission, { status: "Review required", message }); },
      }, undefined, lease);
      if (!receipt || !lease.isCurrent()) return;
      result(passengerLegId, submission, receipt);
      if (receipt.outcome.status === "rejected") await runtime.refresh();
    } catch (failure) { if (lease.isCurrent()) setError({ passengerLegId, message: failure instanceof Error ? failure.message : "This exact seat assignment could not be confirmed." }); }
    finally { release(); intent.finishSeat(passengerLegId, submission); dispose(resource); }
  }
  async function resolve(record: OriginalRunOperation) {
    if (!draft.feedback || !active) return;
    const resource = acquire(), lease = resource.capture(), passengerLegId = active.id, submission = draft.feedback.submission;
    setResolving(record.envelope.operationId); setError(null);
    try {
      const receipt = await originals.resolve(record);
      if (!receipt || !lease.isCurrent() || receipt.command !== "assignSeat" || receipt.runId !== state.runId || receipt.operationId !== record.envelope.operationId) return;
      result(passengerLegId, submission, receipt);
      await runtime.refresh();
    } catch (failure) { if (lease.isCurrent()) setError({ passengerLegId, message: failure instanceof Error ? failure.message : "The exact original assignment could not be confirmed." }); }
    finally { if (lease.isCurrent()) setResolving(null); dispose(resource); }
  }

  // After a seat is assigned, the result offers the next selected passenger who still needs one.
  const nextSeatless = draft.feedback?.status === "Completed" ? legs.find(row => row.id !== active?.id && !row.seat && !row.boarded && selection.selectedLegIds.includes(row.id)) : undefined;
  const nextPerson = state.passengers.find(row => row.id === nextSeatless?.passengerId);
  return <section aria-label="Seat map"><Panel title={`Choose a seat for ${name}`}>
    <TravellerSelect id="seat-traveller" label="Seat passenger" state={state} legs={legs} selection={selection} controller={runtime.selection} />
    <div className={`${styles.actions} ${styles.seatActions}`}><p>Current seat {active?.seat ?? "not assigned"} · {cabin ?? "Unavailable cabin"}</p><Button disabled={!canOperate || !active || !target || submitting || unresolved || active.boarded || !!target.passengerLegId || target.cabin !== cabin || !!resolving} loading={draft.busy} onClick={() => void assign()}>Assign {draft.chosen || "seat"}</Button></div>
    {!active || !person || !layout ? <Notice title="Seat map unavailable">Select a passenger on this flight to choose a seat.</Notice> : null}
    {active?.boarded && <Notice title="Passenger already boarded">A boarded passenger cannot move seats.</Notice>}
    <UnconfirmedRequests runId={state.runId} moduleId="passenger-desk" busy={submitting || !!resolving} inline={draft.feedback?.status === "Unconfirmed"}>Resolve the exact original before another action in this run.</UnconfirmedRequests>
    {error?.passengerLegId === selection.activeLegId && <Notice tone="warning" title="Seat assignment could not be confirmed">{error.message}</Notice>}
    {draft.feedback && <div className={styles.assignment} role="status" aria-label={`Seat assignment for ${name}`}><StatusBadge tone={draft.feedback.status === "Completed" ? "success" : draft.feedback.status === "Recording" || draft.feedback.status === "Not attempted" ? "neutral" : "warning"}>{resultLabel(draft.feedback.status, "seat", developer)}</StatusBadge><strong>{name} · seat {draft.feedback.seat}</strong><p>{developer ? draft.feedback.message : draft.feedback.status === "Completed" ? `Seat ${draft.feedback.seat} assigned.` : draft.feedback.status === "Unconfirmed" ? "Not confirmed. Check again before your next action." : draft.feedback.status === "Recording" ? "Assigning the seat." : draft.feedback.message}</p>{nextSeatless && nextPerson && <Button variant="secondary" onClick={() => runtime.selection.setParty(selection.selectedLegIds, nextSeatless.id)}>Next: choose a seat for {nextPerson.givenName} {nextPerson.familyName}</Button>}{draft.feedback.operationId && <DeveloperOnly inline><small className={styles.originalId}>Original {draft.feedback.operationId}</small></DeveloperOnly>}{original && (developer || draft.feedback.status === "Unconfirmed") && <Button variant="secondary" disabled={!!resolving} loading={resolving === original.envelope.operationId} aria-label={developer ? undefined : `Check again: seat assignment for ${name}`} onClick={() => void resolve(original)}>{developer ? `Resolve original seat assignment for ${name}` : "Check again"}</Button>}</div>}
    {layout && <><div className={styles.seatLegend}><span>Free</span><span>Occupied</span><span>Current</span><span>Selected</span><span>ABC · aisle · DEF</span><DeveloperOnly inline className="border-0"><span>Fictional {layout.capacity}-seat layout</span></DeveloperOnly></div><div className={styles.seatMap} ref={seatMap}>{[...new Set(layout.seats.map(row => row.cabin))].map(group => <div key={group}><h3>{group}</h3>{[...new Set(layout.seats.filter(row => row.cabin === group).map(row => row.row))].map(row => <div className={styles.seatRow} key={row}><span className={styles.rowNumber}>{row}</span>{layout.seats.filter(seat => seat.row === row && seat.cabin === group).map(position => {
      const seat = state.seats.find(row => row.flightLegId === flight.id && row.label === position.label), occupied = !!seat?.passengerLegId;
      return <span className={position.column === "D" ? styles.aisleSeat : undefined} key={position.label}><Button variant="secondary" className={[styles.seatButton, occupied ? styles.occupiedSeat : "", active?.seat === position.label ? styles.currentSeat : "", draft.chosen === position.label ? styles.chosenSeat : ""].join(" ")} aria-label={`Seat ${position.label}, ${occupied ? "occupied" : "free"}${position.cabin !== cabin ? ", different cabin" : ""}`} data-first-free={position.label === firstFree ? "" : undefined} aria-pressed={draft.chosen === position.label} disabled={!canOperate || !active || active.boarded || !seat || occupied || position.cabin !== cabin} onClick={() => { if (active) intent.chooseSeat(active.id, position.label); }}>{position.label}</Button></span>;
    })}</div>)}</div>)}</div></>}
  </Panel></section>;
}
