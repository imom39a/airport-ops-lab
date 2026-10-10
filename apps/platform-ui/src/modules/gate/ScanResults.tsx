import { useEffect } from "react";
import type { Snapshot } from "@airline/contracts";
import { boardingFeedback } from "@airline/operational-client";
import { Disclosure, Button } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import type { OriginalRunOperation } from "../../runtime";
import styles from "./Gate.module.css";

function scanResult(record: OriginalRunOperation, snapshot: Snapshot) {
  const feedback = record.receipt ? boardingFeedback({ envelope: record.envelope, receipt: record.receipt }, snapshot.state) : null;
  const title = record.state !== "terminal" ? "Boarding result not confirmed" : feedback?.code === "ALREADY_BOARDED" ? "Already boarded" : feedback?.code === "WRONG_FLIGHT" ? "Wrong flight" : (feedback?.status ?? record.outcome?.status) === "committed" ? "Boarding completed" : "Review required";
  return <><strong>{title}</strong><p>{feedback?.message ?? record.message}</p>{feedback && <p>{feedback.name} · seat {feedback.seat ?? "Unassigned"}</p>}<small className={styles.secondary}>Original {record.envelope.operationId}</small></>;
}

export function ScanResults({ records, snapshot, flightId, busy, resolve }: { records: readonly OriginalRunOperation[]; snapshot: Snapshot; flightId: string; busy: boolean; resolve: (record: OriginalRunOperation) => unknown }) {
  const { runtime, originals } = useModuleContext();
  const scans = records.filter(row => row.envelope.command === "boardPassenger").slice(-8), latest = scans.at(-1);
  const identities = scans.map(row => row.envelope.operationId).join(":");
  useEffect(() => {
    const resource = runtime.resource("gate"), lease = resource.capture();
    // Stored summaries retain interpretation. Current authorized reads restore
    // observations without re-dispatching any scan or caching private receipts.
    async function restore() {
      for (const record of scans) {
        if (!lease.isCurrent() || lease.context.runId !== snapshot.runId) return;
        if (record.state !== "terminal" || record.receipt) continue;
        try { await originals.resolve(record); } catch { return; }
      }
    }
    void restore();
    return () => resource.dispose();
  }, [runtime, originals, snapshot.runId, flightId, identities]);
  if (!latest) return null;
  return <><div role="status" aria-label="Latest boarding result" className={styles.result}><p className={styles.secondary}>Last virtual-token result</p>{scanResult(latest, snapshot)}{latest.state !== "terminal" && <p>Resolve the original request before another scan.</p>}{!latest.receipt && <Button variant="secondary" disabled={busy} onClick={() => resolve(latest)}>Resolve original boarding request</Button>}</div><Disclosure aria-label={`Recent scan attempts · ${scans.length}`} className={styles.result} summary={<>Recent scan attempts · {scans.length}</>}><div role="region" aria-label="Virtual token scan history" tabIndex={0} className={styles.historyRegion}><ol className={styles.history}>{scans.map(record => <li key={record.envelope.operationId}>{scanResult(record, snapshot)}</li>)}</ol></div></Disclosure></>;
}
