import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@airline/ui";
import type { ContextLease } from "@airline/operational-client";
import type { OperatingRuntimeController } from "./contracts";
import type { TrainingSource } from "./training-source";
import { TrainingComparison } from "./TrainingComparison";

/** The shared run owner admits comparison reads; source delivery never installs synthetic state. */
export function TrainingComparisonHost({ runtime, source, moduleId }: {
  runtime: OperatingRuntimeController;
  source: TrainingSource;
  moduleId: "lab" | "home";
}) {
  const frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot), observations = useSyncExternalStore(source.subscribe, source.snapshot);
  const [busy, setBusy] = useState(false), sequence = useRef(0);
  const active = useRef<ReturnType<OperatingRuntimeController["resource"]> | null>(null);
  const runId = frame.phase === "ready" && frame.context?.training ? frame.view?.snapshot.runId : null;
  const cancel = useCallback(() => { ++sequence.current; active.current?.dispose(); active.current = null; }, []);
  const refresh = useCallback(async () => {
    cancel();
    const witness = source.snapshot().witness, current = runtime.snapshot();
    if (!witness?.isCurrent() || current.phase !== "ready" || !current.context?.training) { setBusy(false); return; }
    const resource = runtime.resource(moduleId), lease = resource.capture(), serial = ++sequence.current;
    active.current = resource; setBusy(true);
    const admission: ContextLease = { context: lease.context, signal: AbortSignal.any([lease.signal, witness.signal]), isCurrent: () => lease.isCurrent() && witness.isCurrent() && serial === sequence.current };
    try { await runtime.refreshTraining(admission); }
    finally {
      resource.dispose();
      if (serial === sequence.current) { active.current = null; setBusy(false); }
    }
  }, [runtime, source, moduleId, cancel]);
  useEffect(() => {
    if (!runId) return;
    const owner = runtime.capture(), witness = observations.witness;
    const retire = () => { cancel(); runtime.forgetTrainingComparison(owner); };
    if (witness?.isCurrent()) { witness.signal.addEventListener("abort", retire, { once: true }); void refresh(); }
    else { retire(); setBusy(false); }
    return () => { witness?.signal.removeEventListener("abort", retire); retire(); };
  }, [runtime, runId, frame.view?.snapshot.cursor.sequence, observations.witness, refresh, cancel]);
  if (!runId || !frame.context?.training) return null;
  return <TrainingComparison training={frame.context.training} actions={<Button disabled={busy || !observations.witness?.isCurrent()} loading={busy} onClick={() => void refresh()}>Refresh training comparison</Button>} />;
}
