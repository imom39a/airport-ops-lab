import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Flight, OperationalState, PassengerLeg, Receipt } from "@airline/contracts";
import { Button, FormField, Notice, Panel, Select, StatusBadge } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import type { OriginalRunOperation, OperatingRuntimeController, SelectionState } from "../../runtime";
import { PassengerIntent } from "./intent";
import styles from "./PassengerDesk.module.css";

type Resource = ReturnType<OperatingRuntimeController["resource"]>;

export function Seats({ state, flight, legs, selection, intent, canOperate }: { state: OperationalState; flight: Flight; legs: PassengerLeg[]; selection: SelectionState; intent: PassengerIntent; canOperate: boolean }) {
  const { runtime, originals, workspace } = useModuleContext();
  const local = useSyncExternalStore(intent.subscribe, intent.snapshot), records = useSyncExternalStore(originals.subscribe, originals.snapshot);
  const [error, setError] = useState<{ passengerLegId: string; message: string } | null>(null), [resolving, setResolving] = useState<string | null>(null);
  const resources = useRef(new Set<Resource>());
  useEffect(() => () => { for (const resource of resources.current) resource.dispose(); resources.current.clear(); }, [runtime, intent]);
  const active = legs.find(row => row.id === selection.activeLegId), person = state.passengers.find(row => row.id === active?.passengerId);
  const name = person ? `${person.givenName} ${person.familyName}` : "the unavailable traveller";
  const layout = state.layouts.find(row => row.id === flight.layoutId), cabin = state.coupons.find(row => row.id === active?.couponId)?.cabin;
  const draft = local.seats[selection.activeLegId] ?? intent.seatDraft(selection.activeLegId);
  const target = state.seats.find(row => row.flightLegId === flight.id && row.label === draft.chosen);
  const unresolved = records.some(row => row.runId === state.runId && row.workspaceId === workspace.id && row.state !== "terminal");
  const submitting = Object.values(local.seats).some(row => row.busy) || local.busy;
  const original = records.find(row => row.runId === state.runId && row.workspaceId === workspace.id && row.envelope.operationId === draft.feedback?.operationId && row.envelope.command === "assignSeat" && row.envelope.payload.passengerLegId === selection.activeLegId && row.envelope.payload.seat === draft.feedback?.seat);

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

  return <section aria-label="Seat map"><Panel title={`Choose a seat for ${name}`}>
    <FormField id="seat-traveller" label="Seat traveller">{props => <Select {...props} aria-label="Seat traveller" value={selection.activeLegId} onValueChange={id => { if (legs.some(row => row.id === id)) runtime.selection.setParty(runtime.selection.snapshot().selectedLegIds, id); }} options={legs.map(leg => { const person = state.passengers.find(row => row.id === leg.passengerId); return { value: leg.id, label: person ? `${person.givenName} ${person.familyName}` : `Unavailable target ${leg.id}`, disabled: !person }; })} />}</FormField>
    <div className={styles.actions}><p>Current seat {active?.seat ?? "not assigned"} · {cabin ?? "Unavailable cabin"}</p><Button disabled={!canOperate || !active || !target || submitting || unresolved || active.boarded || !!target.passengerLegId || target.cabin !== cabin || !!resolving} loading={draft.busy} onClick={() => void assign()}>Assign {draft.chosen || "seat"}</Button></div>
    {!active || !person || !layout ? <Notice title="Exact seat context unavailable">This address cannot choose another traveller, flight or layout.</Notice> : null}
    {active?.boarded && <Notice title="Traveller already boarded">This traveller cannot move seats.</Notice>}
    {unresolved && <Notice tone="warning" title="Original request unresolved">Resolve the exact original before another action in this run.</Notice>}
    {error?.passengerLegId === selection.activeLegId && <Notice tone="warning" title="Seat assignment could not be confirmed">{error.message}</Notice>}
    {draft.feedback && <div className={styles.assignment} role="status" aria-label={`Seat assignment for ${name}`}><StatusBadge tone={draft.feedback.status === "Completed" ? "success" : draft.feedback.status === "Recording" || draft.feedback.status === "Not attempted" ? "neutral" : "warning"}>{draft.feedback.status}</StatusBadge><strong>{name} · seat {draft.feedback.seat}</strong><p>{draft.feedback.message}</p>{draft.feedback.operationId && <small className={styles.originalId}>Original {draft.feedback.operationId}</small>}{original && <Button variant="secondary" disabled={!!resolving} loading={resolving === original.envelope.operationId} onClick={() => void resolve(original)}>Resolve original seat assignment for {name}</Button>}</div>}
    {layout && <><div className={styles.seatLegend}><span>Free</span><span>Occupied</span><span>Current</span><span>Selected</span><span>ABC · aisle · DEF</span><span>Fictional {layout.capacity}-seat layout</span></div><div className={styles.seatMap}>{[...new Set(layout.seats.map(row => row.cabin))].map(group => <div key={group}><h3>{group}</h3>{[...new Set(layout.seats.filter(row => row.cabin === group).map(row => row.row))].map(row => <div className={styles.seatRow} key={row}><span className={styles.rowNumber}>{row}</span>{layout.seats.filter(seat => seat.row === row && seat.cabin === group).map(position => {
      const seat = state.seats.find(row => row.flightLegId === flight.id && row.label === position.label), occupied = !!seat?.passengerLegId;
      return <span className={position.column === "D" ? styles.aisleSeat : undefined} key={position.label}><Button variant="secondary" className={[styles.seatButton, occupied ? styles.occupiedSeat : "", active?.seat === position.label ? styles.currentSeat : "", draft.chosen === position.label ? styles.chosenSeat : ""].join(" ")} aria-label={`Seat ${position.label}, ${occupied ? "occupied" : "free"}${position.cabin !== cabin ? ", different cabin" : ""}`} aria-pressed={draft.chosen === position.label} disabled={!canOperate || !active || active.boarded || !seat || occupied || position.cabin !== cabin} onClick={() => { if (active) intent.chooseSeat(active.id, position.label); }}>{position.label}</Button></span>;
    })}</div>)}</div>)}</div></>}
  </Panel></section>;
}
