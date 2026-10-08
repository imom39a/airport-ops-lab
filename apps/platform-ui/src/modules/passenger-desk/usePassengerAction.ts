import { useEffect, useRef, useState } from "react";
import type { OperatingRuntimeController, OriginalOperationsController, OriginalRunOperation } from "../../runtime";
import type { PassengerIntent } from "./intent";

type Resource = ReturnType<OperatingRuntimeController["resource"]>;
interface Submission {
  command: "acceptBag" | "printDocument" | "reprintDocument";
  payload: Record<string, unknown>;
  expected: Record<string, number>;
  failureMessage: string;
  failureCurrent?: () => boolean;
}
type Action = Submission & { kind: "submit" } | { kind: "resolve"; record: OriginalRunOperation; failureMessage: string };

/** One keyed Bag or Documents mount owns preparation; originals keep submitted work. */
export function usePassengerAction(runtime: OperatingRuntimeController, originals: OriginalOperationsController, intent?: PassengerIntent) {
  const [busy, setBusy] = useState(false), [resolving, setResolving] = useState<string | null>(null), [error, setError] = useState<string | null>(null);
  const resources = useRef(new Set<Resource>());
  useEffect(() => () => { for (const resource of resources.current) resource.dispose(); resources.current.clear(); }, [runtime, intent]);
  function dispose(resource: Resource) { resource.dispose(); resources.current.delete(resource); }
  async function run(action: Action) {
    if (resources.current.size) return;
    const resource = runtime.resource("passenger-desk"); resources.current.add(resource);
    const lease = resource.capture();
    if (!lease.isCurrent()) { dispose(resource); return; }
    const failed = (message: string) => { if (lease.isCurrent() && (action.kind === "resolve" || !action.failureCurrent || action.failureCurrent())) setError(message); };
    if (action.kind === "submit") setBusy(true); else setResolving(action.record.envelope.operationId);
    setError(null);
    try {
      const receipt = action.kind === "resolve" ? await originals.resolve(action.record) : await runtime.command(action.command, action.payload, action.expected, { failed }, undefined, lease);
      if (receipt && lease.isCurrent() && (action.kind === "resolve" || receipt.outcome.status === "rejected")) await runtime.refresh();
    } catch (failure) { failed(failure instanceof Error ? failure.message : action.failureMessage); }
    finally { if (lease.isCurrent()) { setBusy(false); setResolving(null); } dispose(resource); }
  }
  return {
    busy, resolving, error,
    submit: (submission: Submission) => run({ ...submission, kind: "submit" }),
    resolve: (record: OriginalRunOperation, failureMessage: string) => run({ kind: "resolve", record, failureMessage }),
  };
}
