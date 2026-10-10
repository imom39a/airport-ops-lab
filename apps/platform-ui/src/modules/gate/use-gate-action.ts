import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CommandName } from "@airline/contracts";
import { useModuleContext } from "../../platform/module-context";
import type { OriginalRunOperation, OperatingRuntimeController } from "../../runtime";

export type GateCommand = Extract<CommandName, "bindReader" | "acknowledgeReadiness" | "startBoarding" | "pauseBoarding" | "boardPassenger" | "closeoutFlight">;
type Resource = ReturnType<OperatingRuntimeController["resource"]>;

export function useGateAction(runId: string, flightId: string) {
  const { runtime, originals, workspace } = useModuleContext();
  const records = useSyncExternalStore(originals.subscribe, originals.snapshot);
  const resources = useRef(new Set<Resource>());
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  useEffect(() => () => { for (const resource of resources.current) resource.dispose(); resources.current.clear(); }, [runtime, runId, flightId]);
  const current = records.filter(row => row.runId === runId && row.workspaceId === workspace.id);
  const pending = current.find(row => row.state !== "terminal");
  const flightRecords = current.filter(row => row.envelope.payload.flightLegId === flightId);
  async function execute(action: { command: GateCommand; payload: Record<string, unknown>; expected: Record<string, number> } | { record: OriginalRunOperation }) {
    if (resources.current.size) return null;
    const resource = runtime.resource("gate"), lease = resource.capture();
    if (!lease.isCurrent() || lease.context.runId !== runId) { resource.dispose(); return null; }
    resources.current.add(resource); setBusy(true); setError(null);
    try {
      const receipt = "record" in action ? await originals.resolve(action.record)
        : await runtime.command(action.command, action.payload, action.expected, { failed: message => { if (lease.isCurrent()) setError(message); } }, undefined, lease);
      if (receipt && lease.isCurrent() && ("record" in action || receipt.outcome.status === "rejected")) await runtime.refresh();
      return receipt;
    } catch (failure) {
      if (lease.isCurrent()) setError(failure instanceof Error ? failure.message : "The exact Gate request could not be confirmed.");
      return null;
    } finally {
      if (lease.isCurrent()) setBusy(false);
      resource.dispose(); resources.current.delete(resource);
    }
  }
  return { busy, error, pending, flightRecords, submit: (command: GateCommand, payload: Record<string, unknown>, expected: Record<string, number>) => execute({ command, payload, expected }), resolve: (record: OriginalRunOperation) => execute({ record }) };
}
