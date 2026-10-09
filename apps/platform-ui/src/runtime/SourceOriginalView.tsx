import { useState } from "react";
import { Button, Notice, Panel, StatusBadge } from "@airline/ui";
import type { OriginalSourceOperation } from "./source-original";
import styles from "./SourceOriginalView.module.css";

/** A protocol-specific view; receipt observations stay under their existing owner. */
export function SourceOriginalView({ record, busy = false, onResolve, onResume, onAcknowledge }: {
  record: OriginalSourceOperation; busy?: boolean; onResolve: () => Promise<unknown>; onResume?: () => Promise<unknown>; onAcknowledge: () => void;
}) {
  const [pending, setPending] = useState(false), [problem, setProblem] = useState("");
  const status = record.receipt?.status ?? record.outcome?.status ?? "unknown", terminal = record.state === "terminal";
  async function act(work: () => Promise<unknown>) { setPending(true); setProblem(""); try { await work(); } catch (failure) { setProblem(failure instanceof Error ? failure.message : "The original result remains uncertain."); } finally { setPending(false); } }
  const attribution = record.observation?.state === "retained" ? record.observation.clientAttribution?.clientAttribution : null;
  return <Panel title="Original external request" actions={<StatusBadge tone={status === "confirmed" ? "success" : status === "rejected" ? "danger" : "warning"}>{status}</StatusBadge>}>
    <dl className={styles.facts}>
      <div><dt>Original operation</dt><dd>{record.envelope.operationId}</dd></div><div><dt>Actor and realm</dt><dd>{record.actorId} · {record.realm}</dd></div>
      <div><dt>Workspace</dt><dd>{record.workspaceId}</dd></div><div><dt>Command and gate</dt><dd>{record.envelope.command} · {record.envelope.payload.gate}</dd></div>
      <div><dt>Source record</dt><dd>{record.envelope.recordId}</dd></div><div><dt>Original connection</dt><dd>{record.target.connectionId}</dd></div>
      <div><dt>Original installation</dt><dd>{record.target.installation.id} · {record.target.namespace}</dd></div><div><dt>Original provider operation</dt><dd>{record.target.providerOperationId}</dd></div>
      <div><dt>Source generation and revision</dt><dd>{record.envelope.generation} · {record.envelope.expectedRevision}</dd></div>
      <div><dt>Dispatch evidence</dt><dd>{record.receipt ? `${record.receipt.dispatchAdmission ?? "not-sent"} · ${record.receipt.attempts ?? 0} attempts` : "Resolve to read current original evidence."}</dd></div>
      {attribution && <div><dt>Original client</dt><dd>{attribution.code} · {attribution.station}</dd></div>}
    </dl>
    <p>{record.message}</p>
    {record.observation?.state === "archived" && <Notice title="Original details archived">The matched terminal outcome and exact original identity remain available. Detailed history and result values are unavailable.</Notice>}
    {record.receipt?.code && <p>{record.receipt.code}</p>}
    {problem && <Notice title="Original result not confirmed" tone="warning">{problem}</Notice>}
    <div className={styles.actions}>
      <Button variant="secondary" loading={busy || pending} onClick={() => void act(onResolve)}>Resolve original external request</Button>
      {onResume && record.observation?.state === "retained" && record.observation.resumption === "eligible" && <Button loading={busy || pending} onClick={() => void act(onResume)}>Resume original unsent request</Button>}
      {terminal && <Button variant="ghost" disabled={busy || pending} onClick={onAcknowledge}>Acknowledge request result</Button>}
    </div>
  </Panel>;
}
