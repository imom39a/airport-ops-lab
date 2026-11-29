import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { OperationalState, PassengerLeg } from "@airline/contracts";
import { checkInParty } from "@airline/operational-client";
import { Button, DeveloperOnly, Notice, StatusBadge, useDeveloperMode } from "@airline/ui";
import { UnconfirmedRequests } from "../../runtime/UnconfirmedRequests";
import { useModuleContext } from "../../platform/module-context";
import type { OperatingRuntimeController, OriginalRunOperation, SelectionState } from "../../runtime";
import { PassengerIntent } from "./intent";
import styles from "./PassengerDesk.module.css";
import { resultLabel } from "./result-wording";
import { PartyPasses } from "./PartyPasses";

type Resource = ReturnType<OperatingRuntimeController["resource"]>;

export function PartyCheckIn({ state, legs, selection, intent, canCheckIn, chooseSeat, resolveHold, party = false, canOperate = canCheckIn, addBags }: { state: OperationalState; legs: PassengerLeg[]; selection: SelectionState; intent: PassengerIntent; canCheckIn: boolean; chooseSeat?: (passengerLegId: string) => void; /** Opens the hold resolution for one passenger. */ resolveHold?: (passengerLegId: string) => void; /** The list is one reservation. Its passes print together. */ party?: boolean; canOperate?: boolean; addBags?: () => void }) {
  const { runtime, originals, featureStorage, workspace } = useModuleContext(), developer = useDeveloperMode();
  const local = useSyncExternalStore(intent.subscribe, intent.snapshot), records = useSyncExternalStore(originals.subscribe, originals.snapshot);
  const [error, setError] = useState<string | null>(null), [resolving, setResolving] = useState<string | null>(null);
  const resources = useRef(new Set<Resource>());
  useEffect(() => () => { for (const resource of resources.current) resource.dispose(); resources.current.clear(); }, [runtime, intent]);
  useEffect(() => { void intent.restore(featureStorage, originals).then(() => intent.rememberPartySelection()); }, [intent, featureStorage, originals]);
  const chosenIds = selection.selectedLegIds.filter(id => legs.some(leg => leg.id === id));
  // A passenger with a review hold or without a seat cannot be checked in. Neither is sent.
  // Each blocker is named beside the action with its own way out.
  const blocked = chosenIds.flatMap(id => {
    const leg = legs.find(row => row.id === id);
    if (!leg || leg.accepted) return [];
    return [...(leg.hold ? [{ leg, reason: "Review hold", fix: "hold" as const }] : []), ...(!leg.seat ? [{ leg, reason: "Needs seat", fix: "seat" as const }] : [])];
  });
  const selectedIds = chosenIds.filter(id => !blocked.some(row => row.leg.id === id));
  const nameOf = (leg: PassengerLeg) => { const person = state.passengers.find(row => row.id === leg.passengerId); return person ? `${person.givenName} ${person.familyName}` : "Unavailable passenger"; };
  const unresolved = records.some(row => row.runId === state.runId && row.workspaceId === workspace.id && row.state !== "terminal");
  const unavailableTargets = [...new Set([...local.rows, ...(local.draftTargets ?? [])].filter(row => !legs.some(leg => leg.id === row.passengerLegId)).map(row => row.passengerLegId))];
  const unavailable = unavailableTargets.length > 0;

  function acquire() {
    const resource = runtime.resource("passenger-desk"); resources.current.add(resource); return resource;
  }
  function dispose(resource: Resource) { resource.dispose(); resources.current.delete(resource); }
  async function submit() {
    if (!canCheckIn || unresolved || unavailable || !selectedIds.length) return;
    const resource = acquire(), lease = resource.capture();
    const current = runtime.snapshot().view?.snapshot;
    if (!current || current.runId !== state.runId || !lease.isCurrent()) { dispose(resource); return; }
    let revision = 0, release = () => {};
    setError(null);
    try {
      // Preserve checkbox order and each actual displayed target/revision.
      const targets = selectedIds.map(id => {
        const leg = legs.find(row => row.id === id), person = state.passengers.find(row => row.id === leg?.passengerId);
        if (!leg || !person) throw Error("This passenger is unavailable.");
        return { passengerLegId: leg.id, revision: leg.revision, name: `${person.givenName} ${person.familyName}` };
      });
      revision = intent.begin();
      release = resource.own(() => intent.finish(revision));
      await checkInParty(targets, {
        initialize: rows => { if (lease.isCurrent()) intent.initialize(revision, targets, rows); },
        update: (id, patch) => { if (lease.isCurrent()) intent.updateParty(revision, id, patch); },
        committed: id => { if (lease.isCurrent()) { const selected = runtime.selection.snapshot(); intent.chooseParty(selected.selectedLegIds.filter(value => value !== id)); } },
        command: async (command, payload, expected, feedback) => {
          if (!lease.isCurrent()) return null;
          const receipt = await runtime.command(command, payload, expected, {
            started: envelope => { if (lease.isCurrent()) feedback.started?.(envelope); },
            unconfirmed: () => { if (lease.isCurrent()) feedback.unconfirmed?.(); },
            failed: message => { if (lease.isCurrent()) feedback.failed?.(message); },
          }, undefined, lease);
          return lease.isCurrent() ? receipt : null;
        },
      });
    } catch (failure) { if (lease.isCurrent()) setError(failure instanceof Error ? failure.message : "This exact party could not be submitted."); }
    finally { release(); intent.finish(revision); dispose(resource); }
  }

  async function resolve(original: OriginalRunOperation) {
    const resource = acquire(), lease = resource.capture();
    setResolving(original.envelope.operationId); setError(null);
    try {
      const receipt = await originals.resolve(original);
      if (!receipt || !lease.isCurrent()) return;
      intent.applyReceipt(original, receipt, lease);
      if (receipt.outcome.status === "committed") {
        const selected = runtime.selection.snapshot();
        intent.chooseParty(selected.selectedLegIds.filter(id => id !== original.envelope.payload.passengerLegId));
      }
      await runtime.refresh();
    } catch (failure) { if (lease.isCurrent()) setError(failure instanceof Error ? failure.message : "The exact original could not be confirmed."); }
    finally { if (lease.isCurrent()) setResolving(null); dispose(resource); }
  }

  // A request checked from another screen is already settled. Apply its receipt to this row
  // so the agent is not asked to check it twice.
  const settledElsewhere = local.rows.map(row => row.status === "Unconfirmed" ? intent.original(row, records) : undefined).find(original => original?.state === "terminal");
  useEffect(() => { if (settledElsewhere && !resolving && !local.busy) void resolve(settledElsewhere); }, [settledElsewhere?.envelope.operationId, resolving, local.busy]);
  // A result that the passenger's later state has overtaken is no longer news.
  const shown = local.rows.filter(row => { const leg = legs.find(value => value.id === row.passengerLegId); return !(leg && (row.status === "Review required" || row.status === "Not attempted") && (leg.accepted || leg.revision !== row.revision)); });
  return <><div className={styles.actions}>
    <Button loading={local.busy} disabled={!canCheckIn || !selectedIds.length || local.restoring || !!local.problem || unresolved || unavailable || !!resolving} onClick={() => void submit()}>{selectedIds.length ? `Check in ${selectedIds.length} ${selectedIds.length === 1 ? "passenger" : "passengers"}` : "Check in"}</Button>
    <p>{selectedIds.length ? "One result per passenger." : chosenIds.length ? "No selected passenger is ready for check-in." : "Select passengers to check in."}</p>
  </div>
    {blocked.length > 0 && <ul className={styles.blocked} aria-label="Not ready for check-in">{blocked.map(({ leg, reason, fix }) => <li key={`${leg.id}:${fix}`}><StatusBadge tone="warning">{reason}</StatusBadge><span>{nameOf(leg)}{fix === "hold" && leg.hold ? ` · ${leg.hold.reason}` : ""}</span>{fix === "seat" ? chooseSeat && <Button variant="secondary" onClick={() => chooseSeat(leg.id)}>Choose seat</Button> : resolveHold && <Button variant="secondary" onClick={() => resolveHold(leg.id)}>Resolve hold</Button>}</li>)}</ul>}
    <PartyPasses state={state} legs={party ? legs : legs.filter(leg => chosenIds.includes(leg.id) || local.rows.some(row => row.passengerLegId === leg.id))} canOperate={canOperate} primary={!selectedIds.length} addBags={addBags} />
    {local.problem && <Notice tone="warning" title={developer ? "Passenger intent unavailable" : "Check-in is unavailable"}>{local.problem}</Notice>}
    {unavailable && <Notice tone="warning" title="A selected passenger is no longer on this flight">Select the passengers again before checking in.<DeveloperOnly inline> Unavailable stored targets: {unavailableTargets.join(", ")}.</DeveloperOnly></Notice>}
    {error && <Notice tone="warning" title="Check-in could not be confirmed">{error}</Notice>}
    <UnconfirmedRequests runId={state.runId} moduleId="passenger-desk" busy={local.busy || !!resolving} inline={local.rows.some(row => row.status === "Unconfirmed" && legs.some(leg => leg.id === row.passengerLegId) && !!intent.original(row, records))}>Resolve the exact original before starting another action in this run.</UnconfirmedRequests>
    {!!shown.length && <div className={styles.partyResults} role="status" aria-label="Party check-in results">{shown.map(row => {
      const leg = legs.find(value => value.id === row.passengerLegId), person = state.passengers.find(value => value.id === leg?.passengerId);
      const name = person ? `${person.givenName} ${person.familyName}` : developer ? `Unavailable target ${row.passengerLegId}` : "A passenger no longer on this flight";
      const original = intent.original(row, records);
      return <div className={styles.partyResult} role="group" aria-label={`Check-in result for ${name}`} key={row.passengerLegId}>
        <StatusBadge tone={row.status === "Completed" ? "success" : row.status === "Not attempted" || row.status === "Recording" ? "neutral" : "warning"}>{resultLabel(row.status, "checkIn", developer)}</StatusBadge><strong>{name}</strong><p>{developer ? row.message : row.status === "Completed" ? "Checked in." : row.status === "Unconfirmed" ? "Not confirmed. Check again before your next action." : row.status === "Not attempted" ? "Not sent. An earlier passenger needs attention first." : row.status === "Recording" ? "Checking in." : row.message}</p>
        {row.operationId && <DeveloperOnly inline><small className={styles.originalId}>Original {row.operationId}</small></DeveloperOnly>}
        {!leg && <p>This passenger is no longer on this flight. Select the passengers again.</p>}
        {original && leg && (developer || row.status === "Unconfirmed") && <Button variant="secondary" disabled={!!resolving} loading={resolving === row.operationId} aria-label={developer ? undefined : `Check again: check-in for ${name}`} onClick={() => void resolve(original)}>{developer ? `Resolve original check-in for ${name}` : "Check again"}</Button>}
      </div>;
    })}</div>}
  </>;
}
