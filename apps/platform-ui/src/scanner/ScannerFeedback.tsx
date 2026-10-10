import { Disclosure } from "@airline/ui";
import type { ScannerAttempt } from "@airline/contracts/scanner";
import type { ScannerPresentation } from "@airline/operational-client";
import styles from "./Scanner.module.css";

export const scannerStatusTitle = (status: ScannerAttempt["status"]) => ({ received: "Received", validating: "Validating", boarded: "Boarded", rejected: "Rejected", "outcome-unknown": "Outcome unknown" })[status];

/** Original facts never borrow the current loaded pass or live boarding flag. */
export function ScannerAttemptDetails({ scan }: { scan: ScannerAttempt }) {
  const pass = scan.issuedPass, naming = scan.clientAttribution;
  return <>
    {scan.error && <p>{scan.error.code}: {scan.error.message}</p>}
    <dl className={styles.facts}>
      <div><dt>Receiving flight</dt><dd>{scan.flightLegId}</dd></div><div><dt>Presented flight</dt><dd>{pass ? `${pass.flight.displayFlight} · ${pass.flight.originDate}` : "No issued pass"}</dd></div>
      <div><dt>Original run</dt><dd>{scan.runId}</dd></div><div><dt>Reader</dt><dd>{scan.readerId}</dd></div><div><dt>Desk</dt><dd>{scan.workstationId}</dd></div>
      <div><dt>Pairing</dt><dd>{scan.pairingId}</dd></div><div><dt>Arm</dt><dd>{scan.armId}</dd></div><div><dt>Scan</dt><dd>{scan.scanId}</dd></div>
      <div><dt>Original operation</dt><dd>{scan.operationId ?? "No boarding request"}</dd></div><div><dt>Issued pass reference</dt><dd>{pass?.issuedReference ?? "No issued pass"}</dd></div><div><dt>Issued seat</dt><dd>{pass?.seat ?? "—"}</dd></div>
      {naming && <div><dt>Original client attribution</dt><dd>{naming.code}{naming.friendlyLabel ? ` · ${naming.friendlyLabel}` : ""} · {naming.kind} · {naming.station} · association {naming.associationId} revision {naming.associationRevision}</dd></div>}
    </dl>
    {scan.receipt && <p>Own receipt · {scan.receipt.outcome.status} · {scan.receipt.operationId}</p>}
    <Disclosure summary={<>Original decoded payload</>}><pre className={styles.exact}>{scan.rawPayload}</pre></Disclosure>
    {scan.receipt && <Disclosure summary={<>Original boarding receipt</>}><pre className={styles.exact}>{JSON.stringify(scan.receipt, null, 2)}</pre></Disclosure>}
  </>;
}

export function ScannerFeedback({ presentation, attempt, localStatus }: { presentation: ScannerPresentation | null; attempt: ScannerAttempt | null; localStatus: string | null }) {
  const status = localStatus ?? (attempt ? scannerStatusTitle(attempt.status) : null);
  return status ? <div className={styles.result} role="status" aria-label="Scanner result" data-scan-id={presentation?.scanId ?? attempt?.scanId} data-operation-id={attempt?.operationId ?? undefined}>
    <strong>{status}</strong>{attempt ? <ScannerAttemptDetails scan={attempt} /> : <><p>Scan {presentation?.scanId}</p><p>{localStatus === "Not received" ? "The original presentation was fenced before new input. Arm explicitly to scan again." : "No admitted receipt is confirmed yet."}</p></>}
  </div> : null;
}
