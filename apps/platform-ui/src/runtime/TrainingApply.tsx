import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button, Notice } from "@airline/ui";
import type { OperatingRuntimeController, OriginalOperationsController } from "./contracts";
import type { OriginalTrainingApply } from "./training-original";
import { TrainingOriginalView } from "./TrainingOriginalView";
import styles from "./TrainingComparison.module.css";

/** Apply and explicit absence recovery share the current run owner and mounted Lab lifetime. */
export function TrainingApply({ runtime, originals, workspaceId, runId }: {
  runtime: OperatingRuntimeController; originals: OriginalOperationsController; workspaceId: string; runId: string;
}) {
  const frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  const records = useSyncExternalStore(originals.subscribe, originals.trainingSnapshot), commands = useSyncExternalStore(originals.subscribe, originals.snapshot);
  const pending = records.filter(record => record.workspaceId === workspaceId && record.runId === runId);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const requests = useRef(new Set<ReturnType<OperatingRuntimeController["resource"]>>());
  useEffect(() => () => {
    for (const request of requests.current) request.dispose(); requests.current.clear(); originals.forgetTrainingReceipts(workspaceId);
  }, [originals, workspaceId, runId]);
  const unresolved = commands.some(record => record.workspaceId === workspaceId && record.runId === runId && record.state !== "terminal");
  const enabled = frame.phase === "ready" && frame.view?.snapshot.runId === runId && frame.view.snapshot.run.status === "active" && frame.context?.runRole === "facilitator" && frame.context.training?.overlayReady && frame.connection === "Current" && !!frame.workstation && !pending.length && !unresolved;
  async function act(record?: OriginalTrainingApply) {
    if (busy || !record && !enabled) return;
    const resource = runtime.resource("lab"), lease = resource.capture(); requests.current.add(resource);
    setBusy(true); setProblem("");
    try { return record ? await runtime.resolveTraining(record, lease) : await runtime.applyTraining(lease); }
    catch (failure) { if (lease.isCurrent()) setProblem(failure instanceof Error ? failure.message : "The imported change result remains unconfirmed."); }
    finally { if (lease.isCurrent()) setBusy(false); requests.current.delete(resource); resource.dispose(); }
  }
  return <div className={styles.actionsSection}>
    <div><Button disabled={!enabled || busy} loading={busy} onClick={() => void act()}>Apply supported imported flight change</Button><p className={styles.explanation}>Explicitly apply a supported gate or bounded positive delay at current simulation time. Aircraft, layout and identity changes require a new run.</p></div>
    {pending.map(record => <TrainingOriginalView key={record.request.operationId} record={record} busy={busy} onRecover={() => originals.resolveTraining(record)} onResolve={() => act(record)} onAcknowledge={() => originals.acknowledgeTraining(record)} />)}
    {problem && <Notice title="Imported change result not confirmed" tone="warning">{problem}</Notice>}
  </div>;
}
