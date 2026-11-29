import { useEffect } from "react";
import type { Snapshot } from "@airline/contracts";
import { boardingFeedback } from "@airline/operational-client";
import { Disclosure, Button, useDeveloperMode } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import type { OriginalRunOperation } from "../../runtime";
import styles from "./Gate.module.css";
import { scanNextStep, scanPassengerLine, scanTitle } from "./scan-next-step";

function scanResult(record: OriginalRunOperation, snapshot: Snapshot, compact = false, developer = true) {
  const feedback = record.receipt ? boardingFeedback({ envelope: record.envelope, receipt: record.receipt }, snapshot.state) : null;
  const title = record.state !== "terminal" ? "Boarding result not confirmed" : feedback?.code === "ALREADY_BOARDED" ? "Already boarded" : feedback?.code === "WRONG_FLIGHT" ? "Wrong flight" : (feedback?.status ?? record.outcome?.status) === "committed" ? "Boarded" : "Review required";
  const step = record.state === "terminal" && title !== "Boarded" ? scanNextStep(feedback?.code ?? record.receipt?.outcome.code ?? (record.outcome?.status === "rejected" ? "REJECTED" : undefined)) : null;
  const code = feedback?.code ?? record.receipt?.outcome.code;
  // The agent reads one heading and one message. A pass that matched nobody has no passenger line.
  const plainTitle = !developer && record.state === "terminal" ? scanTitle(code) : null, passenger = developer ? feedback && `${feedback.name} · seat ${feedback.seat ?? "Unassigned"}` : scanPassengerLine(feedback, code);
  return <><strong>{plainTitle ?? title}</strong>{(developer || title !== "Boarded") && <p>{plainTitle ? step : <>{feedback?.message ?? record.message}{step && !developer && <> <span className={styles.nextStepLine}>{step}</span></>}</>}</p>}{passenger && <p>{passenger}</p>}{developer && <>{compact ? <Disclosure summary="Original boarding details"><small className={styles.secondary}>Original {record.envelope.operationId}</small></Disclosure> : <small className={styles.secondary}>Original {record.envelope.operationId}</small>}</>}</>;
}

export function LatestBoardingResult({ latest, snapshot, busy, resolve }: { latest: OriginalRunOperation; snapshot: Snapshot; busy: boolean; resolve: (record: OriginalRunOperation) => unknown }) {
  const developer = useDeveloperMode();
  return <div role="status" aria-label="Latest boarding result" className={`${styles.result} ${styles.latestResult}`}>{latest.state !== "terminal" && <p className={styles.secondary}>{developer ? "Last virtual-token result" : "Last scan"}</p>}{scanResult(latest, snapshot, latest.state === "terminal", developer)}{latest.state !== "terminal" && <p>{developer ? "Resolve the original request before another scan." : "Check this scan again before the next one."}</p>}{!latest.receipt && <Button variant="secondary" disabled={busy} aria-label={developer ? undefined : "Check again: last scan"} onClick={() => resolve(latest)}>{developer ? "Resolve original boarding request" : "Check again"}</Button>}</div>;
}

export function ScanResults({ records, snapshot, flightId, busy, resolve }: { records: readonly OriginalRunOperation[]; snapshot: Snapshot; flightId: string; busy: boolean; resolve: (record: OriginalRunOperation) => unknown }) {
  const { runtime, originals } = useModuleContext(), developer = useDeveloperMode();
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
  return <><LatestBoardingResult latest={latest} snapshot={snapshot} busy={busy} resolve={resolve} /><Disclosure aria-label={`Recent scan attempts · ${scans.length}`} className={styles.result} summary={<>Recent scan attempts · {scans.length}</>}><div role="region" aria-label="Recent scans" tabIndex={0} className={styles.historyRegion}><ol className={styles.history}>{scans.map(record => <li key={record.envelope.operationId}>{scanResult(record, snapshot, false, developer)}</li>)}</ol></div></Disclosure></>;
}
