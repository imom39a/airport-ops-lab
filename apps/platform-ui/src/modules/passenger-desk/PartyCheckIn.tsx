import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { OperationalState, PassengerLeg } from "@airline/contracts";
import { checkInParty } from "@airline/operational-client";
import { Button, Notice, StatusBadge } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import type { OperatingRuntimeController, OriginalRunOperation, SelectionState } from "../../runtime";
import { PassengerIntent } from "./intent";
import styles from "./PassengerDesk.module.css";

type Resource = ReturnType<OperatingRuntimeController["resource"]>;

export function PartyCheckIn({ state, legs, selection, intent, canCheckIn }: { state: OperationalState; legs: PassengerLeg[]; selection: SelectionState; intent: PassengerIntent; canCheckIn: boolean }) {
  const { runtime, originals, featureStorage, workspace } = useModuleContext();
  const local = useSyncExternalStore(intent.subscribe, intent.snapshot), records = useSyncExternalStore(originals.subscribe, originals.snapshot);
  const [error, setError] = useState<string | null>(null), [resolving, setResolving] = useState<string | null>(null);
  const resources = useRef(new Set<Resource>());
  useEffect(() => () => { for (const resource of resources.current) resource.dispose(); resources.current.clear(); }, [runtime, intent]);
  useEffect(() => { void intent.restore(featureStorage, originals).then(() => intent.rememberPartySelection()); }, [intent, featureStorage, originals]);
  const selectedIds = selection.selectedLegIds.filter(id => legs.some(leg => leg.id === id));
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
        if (!leg || !person) throw Error("This exact traveller is unavailable.");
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

  return <><div className={styles.actions}>
    <Button loading={local.busy} disabled={!canCheckIn || !selectedIds.length || local.restoring || !!local.problem || unresolved || unavailable || !!resolving} onClick={() => void submit()}>Check in {selectedIds.length} selected {selectedIds.length === 1 ? "traveller" : "travellers"}</Button>
    <p>One result per person. Accepted travellers leave the selection.</p>
  </div>
    {local.problem && <Notice tone="warning" title="Passenger intent unavailable">{local.problem}</Notice>}
    {unavailable && <Notice tone="warning" title="Stored traveller unavailable">These exact stored targets are unavailable: {unavailableTargets.join(", ")}. No substitute traveller can be submitted.</Notice>}
    {error && <Notice tone="warning" title="Check-in could not be confirmed">{error}</Notice>}
    {unresolved && <Notice tone="warning" title="Original request unresolved">Resolve the exact original before starting another action in this run.</Notice>}
    {!!local.rows.length && <div className={styles.partyResults} role="status" aria-label="Party check-in results">{local.rows.map(row => {
      const leg = legs.find(value => value.id === row.passengerLegId), person = state.passengers.find(value => value.id === leg?.passengerId);
      const name = person ? `${person.givenName} ${person.familyName}` : `Unavailable target ${row.passengerLegId}`;
      const original = intent.original(row, records);
      return <div className={styles.partyResult} role="group" aria-label={`Check-in result for ${name}`} key={row.passengerLegId}>
        <StatusBadge tone={row.status === "Completed" ? "success" : row.status === "Not attempted" || row.status === "Recording" ? "neutral" : "warning"}>{row.status}</StatusBadge><strong>{name}</strong><p>{row.message}</p>
        {row.operationId && <small className={styles.originalId}>Original {row.operationId}</small>}
        {!leg && <p>This exact target is unavailable. Choose a current declared traveller before any new action.</p>}
        {original && leg && <Button variant="secondary" disabled={!!resolving} loading={resolving === row.operationId} onClick={() => void resolve(original)}>Resolve original check-in for {name}</Button>}
      </div>;
    })}</div>}
  </>;
}
