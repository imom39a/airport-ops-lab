import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { OperationalState, PassengerLeg } from "@airline/contracts";
import { Button, Notice } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import type { OperatingRuntimeController } from "../../runtime";
import styles from "./PassengerDesk.module.css";

type Resource = ReturnType<OperatingRuntimeController["resource"]>;

/**
 * After check-in the party's next step is its boarding passes, then its bags.
 * Each pass is its own request, so a lost reply is recovered for that passenger alone.
 */
export function PartyPasses({ state, legs, canOperate, primary, addBags }: { state: OperationalState; legs: PassengerLeg[]; canOperate: boolean; primary: boolean; addBags?: () => void }) {
  const { runtime, originals, workspace } = useModuleContext();
  const records = useSyncExternalStore(originals.subscribe, originals.snapshot);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const resources = useRef(new Set<Resource>());
  useEffect(() => () => { for (const resource of resources.current) resource.dispose(); resources.current.clear(); }, [runtime]);
  const registered = runtime.snapshot().workstation;
  const workstation = registered?.mode === "lobby" ? state.workstations.find(row => row.id === registered.workstationId) : undefined;
  const printer = workstation && state.devices.find(row => row.type === "passPrinter" && workstation.deviceIds.includes(row.id));
  const passes = legs.flatMap(leg => { const document = leg.accepted ? state.boardingDocuments.find(row => row.id === leg.boardingDocumentId && row.passengerLegId === leg.id) : undefined; return document ? [{ leg, document }] : []; });
  // A pass with any print job has been sent to the printer. A reprint is a per-passenger choice.
  const waiting = passes.filter(({ document }) => !state.printJobs.some(job => job.documentKind === "pass" && job.documentId === document.id));
  const unresolved = records.some(row => row.runId === state.runId && row.workspaceId === workspace.id && row.state !== "terminal");
  if (!passes.length) return null;

  async function print() {
    if (!canOperate || !printer || busy || unresolved || !waiting.length) return;
    const resource = runtime.resource("passenger-desk"); resources.current.add(resource);
    const lease = resource.capture();
    setBusy(true); setError(null);
    try {
      for (const { document } of waiting) {
        if (!lease.isCurrent()) return;
        const receipt = await runtime.command("printDocument", { documentId: document.id, documentKind: "pass", deviceId: printer.id }, { documentRevision: document.revision }, { failed: message => { if (lease.isCurrent()) setError(message); } }, undefined, lease);
        // Stop at the first pass that did not print. The agent sees which one and decides.
        if (!receipt || receipt.outcome.status !== "committed") { if (receipt && lease.isCurrent()) { setError(receipt.outcome.message); await runtime.refresh(); } return; }
      }
    } catch (failure) { if (lease.isCurrent()) setError(failure instanceof Error ? failure.message : "The boarding passes could not be printed."); }
    finally { if (lease.isCurrent()) setBusy(false); resource.dispose(); resources.current.delete(resource); }
  }

  const printed = passes.length - waiting.length;
  return <div className={styles.partyPasses} role="group" aria-label="Boarding passes for this party">
    <Button variant={primary && waiting.length ? "primary" : "secondary"} disabled={!canOperate || !printer || busy || unresolved || !waiting.length} loading={busy} onClick={() => void print()}>{waiting.length ? `Print ${waiting.length} boarding ${waiting.length === 1 ? "pass" : "passes"}` : "Boarding passes printed"}</Button>
    {addBags && <Button variant="secondary" onClick={addBags}>Add bags</Button>}
    <p>{printed} of {passes.length} boarding {passes.length === 1 ? "pass" : "passes"} printed.{!printer && " No boarding pass printer is set up at this desk."}</p>
    {error && <Notice tone="warning" title="A boarding pass did not print">{error}</Notice>}
  </div>;
}
