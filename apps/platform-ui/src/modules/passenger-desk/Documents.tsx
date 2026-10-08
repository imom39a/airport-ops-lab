import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { BoardingDocument, OperationalState, PassengerLeg, PrintJob } from "@airline/contracts";
import { Button, FormField, Input, Notice, StatusBadge } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import type { OriginalRunOperation, OperatingRuntimeController } from "../../runtime";
import styles from "./PassengerDesk.module.css";

type Resource = ReturnType<OperatingRuntimeController["resource"]>;
const outputLabel = (state: BoardingDocument["outputState"] | PrintJob["state"]) => state === "issued" ? "Output required" : state === "pending" ? "Recording" : state === "failed" ? "Output failed" : "Completed";

export function Documents({ state, leg, name, canOperate }: { state: OperationalState; leg: PassengerLeg; name: string; canOperate: boolean }) {
  const { runtime, originals, workspace } = useModuleContext();
  const records = useSyncExternalStore(originals.subscribe, originals.snapshot);
  const [busy, setBusy] = useState(false), [resolving, setResolving] = useState<string | null>(null), [error, setError] = useState<string | null>(null);
  const resources = useRef(new Set<Resource>());
  useEffect(() => () => { for (const resource of resources.current) resource.dispose(); resources.current.clear(); }, [runtime]);
  const document = state.boardingDocuments.find(row => row.id === leg.boardingDocumentId && row.passengerLegId === leg.id);
  const jobs = state.printJobs.filter(row => row.documentKind === "pass" && row.documentId === document?.id);
  const registered = runtime.snapshot().workstation;
  const workstation = registered?.mode === "lobby" ? state.workstations.find(row => row.id === registered.workstationId) : undefined;
  const printer = workstation && state.devices.find(row => row.type === "passPrinter" && workstation.deviceIds.includes(row.id));
  const unresolved = records.some(row => row.runId === state.runId && row.workspaceId === workspace.id && row.state !== "terminal");
  const original = document && records.filter(row => row.runId === state.runId && row.workspaceId === workspace.id && (row.envelope.command === "printDocument" || row.envelope.command === "reprintDocument") && row.envelope.payload.documentKind === "pass" && row.envelope.payload.documentId === document.id).at(-1);

  function acquire() { const resource = runtime.resource("passenger-desk"); resources.current.add(resource); return resource; }
  function dispose(resource: Resource) { resource.dispose(); resources.current.delete(resource); }
  async function output() {
    if (!canOperate || !document || !printer || busy || resolving || unresolved) return;
    const resource = acquire(), lease = resource.capture();
    if (!lease.isCurrent()) { dispose(resource); return; }
    const command = jobs.length ? "reprintDocument" : "printDocument";
    const payload = { documentId: document.id, documentKind: "pass", deviceId: printer.id }, expected = { documentRevision: document.revision };
    setBusy(true); setError(null);
    try {
      const receipt = await runtime.command(command, payload, expected, {
        failed: message => { if (lease.isCurrent()) setError(message); },
      }, undefined, lease);
      if (receipt?.outcome.status === "rejected" && lease.isCurrent()) await runtime.refresh();
    } catch (failure) { if (lease.isCurrent()) setError(failure instanceof Error ? failure.message : "The exact output request could not be confirmed."); }
    finally { if (lease.isCurrent()) setBusy(false); dispose(resource); }
  }
  async function resolve(record: OriginalRunOperation) {
    if (busy || resolving) return;
    const resource = acquire(), lease = resource.capture();
    if (!lease.isCurrent()) { dispose(resource); return; }
    setResolving(record.envelope.operationId); setError(null);
    try {
      const receipt = await originals.resolve(record);
      if (receipt && lease.isCurrent()) await runtime.refresh();
    } catch (failure) { if (lease.isCurrent()) setError(failure instanceof Error ? failure.message : "The exact original output could not be confirmed."); }
    finally { if (lease.isCurrent()) setResolving(null); dispose(resource); }
  }

  return <section className={styles.documents} aria-label={`Virtual boarding pass for ${name}`}><h4>Virtual boarding pass</h4>
    {document ? <>
      <div className={styles.pass}><small>LAB AIR · SYNTHETIC PASS</small><strong>{name}</strong><div>Seat {document.seat} · revision {document.revision}</div><FormField id={`pass-token-${leg.id}`} label="Virtual boarding pass token">{props => <Input {...props} readOnly value={document.token} onFocus={event => event.currentTarget.select()} />}</FormField></div>
      <div className={styles.actions}><StatusBadge tone={document.outputState === "succeeded" ? "success" : document.outputState === "failed" ? "warning" : "neutral"}>{outputLabel(document.outputState)}</StatusBadge><Button disabled={!canOperate || !printer || busy || !!resolving || unresolved} loading={busy} onClick={() => void output()}>{jobs.length ? "Reprint pass" : "Output pass"}</Button></div>
      {!printer && <p className={styles.originalId}>Register your own Lobby with a pass printer before output.</p>}
      {jobs.slice(-3).map(job => <div className={styles.outputJob} key={job.id}><StatusBadge tone={job.state === "succeeded" ? "success" : job.state === "failed" ? "warning" : "neutral"}>{outputLabel(job.state)}</StatusBadge><small>{job.failureReason ?? "Virtual pass output"} · {job.deviceId} · document revision {job.documentRevision}</small></div>)}
      {original && <div className={styles.assignment} role="status" aria-label={`Pass output request for ${name}`}><StatusBadge tone={original.state === "terminal" && original.outcome?.status === "committed" ? "success" : "warning"}>{original.state !== "terminal" ? "Unconfirmed" : original.outcome?.status === "committed" ? "Output request recorded" : "Review required"}</StatusBadge><p>{original.message}</p><small className={styles.originalId}>Original {original.envelope.operationId} · document revision {original.envelope.expected.documentRevision} · {String(original.envelope.payload.deviceId)}</small><Button variant="secondary" disabled={busy || !!resolving} loading={resolving === original.envelope.operationId} onClick={() => void resolve(original)}>Resolve original pass output for {name}</Button></div>}
      {unresolved && <Notice tone="warning" title="Original request unresolved">Resolve the exact original before another action in this run.</Notice>}
      {error && <Notice tone="warning" title="Pass output could not be confirmed">{error}</Notice>}
    </> : <p>Check in this traveller to issue their virtual pass.</p>}
  </section>;
}
