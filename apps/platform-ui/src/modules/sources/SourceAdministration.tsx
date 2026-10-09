import { useSyncExternalStore } from "react";
import { Button, FormField, Input, Notice, Panel, StatusBadge, Table } from "@airline/ui";
import type { SourceOriginalResult, SourceRetentionPolicy } from "@airline/contracts";
import type { SourceEvidenceController } from "./evidence-controller";
import styles from "./Sources.module.css";

export function SourceReconciliation({ controller }: { controller: SourceEvidenceController }) {
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot);
  if (!controller.canAdmin()) return <Notice title="Scoped original administration">Current administrator access is required to discover workspace originals. Your retained own original remains available through Original operations.</Notice>;
  return <Panel title="Workspace original request reconciliation" description="Each request keeps its original UUID, dated target and provider route. Recovering observes that original result.">
    <div className={styles.stack}>
      <div className={styles.actions}><Button variant="secondary" loading={state.busy} onClick={() => void controller.refreshOriginals()}>Refresh original requests</Button></div>
      {state.problem && <Notice tone="warning" title="Original observation">{state.problem}</Notice>}
      {!state.busy && !state.operations.length && <p>No unresolved originals are visible in your current workspace scope.</p>}
      {state.operations.map(receipt => {
        const original = state.details[receipt.operationId];
        return <article key={receipt.operationId} className={styles.original} aria-labelledby={`source-discovered-${receipt.operationId}`}>
        <h3 id={`source-discovered-${receipt.operationId}`}>{receipt.operationId}</h3>
        <dl className={styles.facts}>
          <div><dt>Original status</dt><dd><StatusBadge tone={receipt.status === "confirmed" ? "success" : receipt.status === "rejected" || receipt.status === "unknown" ? "warning" : "neutral"}>{receipt.status}</StatusBadge></dd></div>
          <div><dt>Original connection</dt><dd>{receipt.connectionId}</dd></div>
          <div><dt>Original record</dt><dd>{receipt.recordId}</dd></div>
          <div><dt>Source generation</dt><dd>{receipt.generation}</dd></div>
          <div><dt>Dispatch admission / attempts</dt><dd>{receipt.dispatchAdmission ?? "Unavailable"} / {receipt.attempts ?? "Unavailable"}</dd></div>
          {receipt.code && <div><dt>Original evidence code</dt><dd>{receipt.code}</dd></div>}
        </dl>
        {receipt.message && <p>{receipt.message}</p>}
        <div className={styles.actions}><Button variant="secondary" disabled={state.busy} onClick={() => void controller.recover(receipt.operationId)}>Recover original result</Button>
          {original?.state === "retained" && original.resumption === "eligible" && <Button disabled={state.busy} onClick={() => void controller.resume(receipt.operationId)}>Resume unsent original</Button>}
        </div>
        {original && <OriginalDetails original={original} />}
      </article>;
      })}
      {state.nextCursor && <Button variant="secondary" disabled={state.busy} onClick={() => void controller.refreshOriginals(true)}>Load more original requests</Button>}
    </div>
  </Panel>;
}

function OriginalDetails({ original }: { original: SourceOriginalResult }) {
  return <details className={styles.intent}><summary>Captured original route and attribution</summary>
    <dl className={styles.facts}><div><dt>Original actor</dt><dd>{original.actorId}</dd></div><div><dt>Original realm</dt><dd>{original.realm}</dd></div></dl>
    {original.state === "archived" ? <p>Detailed history is archived. Exact original digest: {original.envelopeDigest}</p> : <>
      <dl className={styles.facts}><div><dt>Provider request identity</dt><dd>{original.target.providerOperationId}</dd></div>
        <div><dt>Original namespace / installation</dt><dd>{original.target.namespace} / {original.target.installation.id}</dd></div>
        <div><dt>Original client</dt><dd>{original.clientAttribution?.clientAttribution?.code ?? "Unnamed client"}</dd></div>
        <div><dt>Captured station</dt><dd>{original.clientAttribution?.clientAttribution?.station ?? original.target.station}</dd></div></dl>
      <pre className={styles.intentBody}>{JSON.stringify({ envelope: original.envelope, target: original.target, attribution: original.clientAttribution }, null, 2)}</pre>
    </>}
  </details>;
}

const retentionFields: readonly { key: keyof SourceRetentionPolicy; label: string }[] = [
  { key: "auditEntries", label: "Audit entries" }, { key: "diagnosticEntries", label: "Diagnostic entries" },
  { key: "viewEntries", label: "Authorized view entries" }, { key: "completedOperationDetails", label: "Completed request details" },
  { key: "operationTransitions", label: "Request transitions" }, { key: "callbackEntries", label: "Authenticated callback entries" },
];
async function download(controller: SourceEvidenceController) {
  const artifact = await controller.download(); if (!artifact) return;
  const url = URL.createObjectURL(new Blob([artifact.content], { type: "application/json" })), link = document.createElement("a");
  link.href = url; link.download = artifact.filename; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
export function SourceAudit({ controller }: { controller: SourceEvidenceController }) {
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot);
  return <Panel title="Source audit and retention" description="Inspect current authorized evidence. Unresolved requests, exact operation identities and current source records remain protected.">
    <div className={styles.stack}>
      {!controller.canAdmin() && <Notice title="Source administration unavailable">Refresh current access to inspect this workspace's source evidence.</Notice>}
      <div className={styles.actions}><Button variant="secondary" loading={state.busy} disabled={!controller.canAdmin()} onClick={() => void controller.inspect()}>Inspect source administration</Button>
        <Button variant="secondary" disabled={!controller.canAdmin() || state.busy} onClick={() => void download(controller)}>Download source evidence</Button></div>
      {state.problem && <Notice tone="warning" title="Source administration result">{state.problem}</Notice>}
      {state.message && <Notice tone="success" title="Source administration result">{state.message}</Notice>}
      {state.retention && <form className={styles.stack} onSubmit={event => { event.preventDefault(); void controller.saveRetention(); }}>
        <div className={styles.retention}>{retentionFields.map(field => <FormField key={field.key} id={`source-retention-${field.key}`} label={field.label} hint="1 to 10,000 records">
          {props => <Input {...props} type="number" min={1} max={10000} step={1} value={state.retentionDraft[field.key]} onChange={event => controller.editRetention(field.key, event.target.value)} />}
        </FormField>)}</div>
        <div className={styles.actions}><Button type="submit" disabled={!controller.canAdmin() || state.busy}>Save retention classes</Button></div>
      </form>}
      {state.evidence && <dl className={styles.facts}>
        <div><dt>Authorized unresolved originals</dt><dd>{state.evidence.operations.length}</dd></div>
        <div><dt>Retained operation identities</dt><dd>{state.evidence.storage.operationIdentities}</dd></div>
        <div><dt>Detailed terminal originals</dt><dd>{state.evidence.storage.detailedTerminalOperations}</dd></div>
        <div><dt>Retained authorized views</dt><dd>{state.evidence.storage.views}</dd></div>
      </dl>}
      {state.audit && <Table caption="Source audit entries"><thead><tr><th scope="col">Time</th><th scope="col">Code</th><th scope="col">Original actor</th><th scope="col">Subject</th><th scope="col">Connection</th></tr></thead>
        <tbody>{state.audit.entries.map((entry, index) => <tr key={`${entry.created}:${entry.code}:${index}`}><td>{new Date(entry.created).toISOString()}</td><td>{entry.code}</td><td>{entry.actorId}</td><td>{entry.subject ?? "Unavailable"}</td><td>{entry.connectionId ?? "Unavailable"}</td></tr>)}</tbody></Table>}
      {state.audit && !state.audit.entries.length && <p>No audit entries are visible in the current scope.</p>}
    </div>
  </Panel>;
}
