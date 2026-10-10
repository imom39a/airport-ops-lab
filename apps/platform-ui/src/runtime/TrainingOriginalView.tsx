import { useState } from "react";
import { Button, Notice, Panel, StatusBadge } from "@airline/ui";
import type { OriginalTrainingApply } from "./training-original";
import styles from "./TrainingComparison.module.css";

/** Both hosts present the same original. Only the current Lab host offers exact resend. */
export function TrainingOriginalView({ record, onRecover, onResolve, onAcknowledge, busy = false }: {
  record: OriginalTrainingApply; onRecover: () => Promise<unknown>; onResolve?: () => Promise<unknown>; onAcknowledge: () => void; busy?: boolean;
}) {
  const [pending, setPending] = useState(false), [problem, setProblem] = useState("");
  const terminal = record.state === "terminal", rejected = record.outcome?.status === "rejected";
  async function act(work: () => Promise<unknown>) {
    setPending(true); setProblem("");
    try { await work(); }
    catch (failure) { setProblem(failure instanceof Error ? failure.message : "The original imported result remains unavailable."); }
    finally { setPending(false); }
  }
  return <Panel title={`Original imported-flight request ${record.request.operationId}`} actions={<StatusBadge tone={terminal && !rejected ? "success" : "warning"}>{terminal ? rejected ? "Rejected" : "Confirmed" : record.state === "pending" ? "Pending" : "Result not confirmed"}</StatusBadge>}>
    <dl className={styles.identity}>
      <div><dt>Actor and realm</dt><dd>{record.actorId} · {record.realm}</dd></div><div><dt>Workspace</dt><dd>{record.workspaceId}</dd></div>
      <div><dt>Original run</dt><dd>{record.runId}</dd></div><div><dt>Imported record</dt><dd>{record.importedRecordId}</dd></div>
      <div><dt>Synthetic flight</dt><dd>{record.syntheticFlightId}</dd></div><div><dt>Expected synthetic revision</dt><dd>{record.request.expected.flightRevision}</dd></div>
      {record.clientAttribution && <div><dt>Original client</dt><dd>{record.clientAttribution.friendlyLabel ?? record.clientAttribution.code} · {record.clientAttribution.station}</dd></div>}
    </dl>
    <p>{record.message}</p>
    {record.receipt && <p>{record.receipt.outcome.message}</p>}
    {problem && <Notice title="Original imported result unavailable" tone="warning">{problem}</Notice>}
    <div className={styles.actions}>
      <Button variant="secondary" loading={busy || pending} onClick={() => void act(onResolve ?? onRecover)}>{onResolve ? "Resolve original imported-flight request" : "Recover original imported-flight request"}</Button>
      {terminal && <Button variant="ghost" disabled={busy || pending} onClick={onAcknowledge}>Acknowledge imported change result</Button>}
    </div>
  </Panel>;
}
