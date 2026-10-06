import type { ScannerAttempt } from "@airline/contracts/scanner";
import type { ReaderHistory, ReaderResult } from "./scanner-client";

const labels: Record<string, string> = {
  sending: "Sending", received: "Received", validating: "Validating", boarded: "Boarded",
  rejected: "Rejected", "outcome-unknown": "Outcome unknown", "not-received": "Not received",
};
export function ScannerResult({ result, recover, busy = false }: {
  result: ReaderResult | null; recover?: () => void; busy?: boolean;
}) {
  if (!result) return null;
  const pass = result.issuedPass;
  const client = "clientAttribution" in result ? result.clientAttribution : undefined;
  const message = "message" in result ? result.message : result.error?.message ?? result.receipt?.outcome.message ??
    (result.status === "received" ? "The original presentation is saved. Boarding is not yet confirmed."
      : result.status === "validating" ? "Checking the presented issuance and boarding prerequisites."
      : "Recover the original scan to confirm its outcome.");
  const code = "code" in result ? result.code : "error" in result ? result.error?.code ?? result.receipt?.outcome.code : undefined;
  return <div className={`scan-result reader-result ${result.status === "boarded" ? "success" : result.status === "rejected" || result.status === "outcome-unknown" ? "review" : "pending"}`}
    role="status" aria-label="Scanner result" data-scan-id={result.scanId}
    data-operation-id={"operationId" in result ? result.operationId ?? undefined : undefined}>
    <h3>{labels[result.status]}</h3>
    {code && <strong className="reader-result-code">{code}</strong>}
    <p>{message}</p>
    {"flightLegId" in result && <small>Receiving flight · {result.flightLegId}</small>}
    {pass && <><p>{pass.passenger.givenName} {pass.passenger.familyName} · issued seat {pass.seat ?? "—"}</p>
      <small>Presented flight · {pass.flight.displayFlight} · {pass.flight.originDate}</small></>}
    <small>Original scan · {result.scanId}</small>
    {client && <small>Client · {client.code}{client.friendlyLabel ? ` · ${client.friendlyLabel}` : ""}</small>}
    {recover && <button disabled={busy} onClick={recover}>Recover original scan</button>}
  </div>;
}

function Attempt({ scan, recover, busy }: { scan: ScannerAttempt; recover: (scan: ScannerAttempt) => void; busy: boolean }) {
  const pass = scan.issuedPass;
  return <details className="reader-attempt" data-scan-id={scan.scanId} data-operation-id={scan.operationId ?? undefined}>
    <summary><span>{pass ? `${pass.passenger.givenName} ${pass.passenger.familyName}` : "Unmatched presentation"}</span>
      <strong>{labels[scan.status]}</strong></summary>
    <dl className="reader-facts">
      <div><dt>Receiving flight</dt><dd>{scan.flightLegId}</dd></div>
      <div><dt>Presented flight</dt><dd>{pass ? `${pass.flight.displayFlight} · ${pass.flight.originDate} · ${pass.flight.id}` : "No issued pass resolved"}</dd></div>
      <div><dt>Reader</dt><dd>{scan.readerId}</dd></div>
      <div><dt>Issued seat</dt><dd>{pass?.seat ?? "—"}</dd></div>
      <div><dt>Issuance</dt><dd>{pass?.issuedReference ?? "No issued pass resolved"}</dd></div>
      <div><dt>Run</dt><dd>{scan.runId}</dd></div>
      <div><dt>Pairing</dt><dd>{scan.pairingId}</dd></div>
      <div><dt>Scan</dt><dd>{scan.scanId}</dd></div>
      <div><dt>Operation</dt><dd>{scan.operationId ?? "No boarding request"}</dd></div>
      {scan.clientAttribution && <>
        <div><dt>Client code</dt><dd>{scan.clientAttribution.code}</dd></div>
        {scan.clientAttribution.friendlyLabel && <div><dt>Client label</dt><dd>{scan.clientAttribution.friendlyLabel}</dd></div>}
        <div><dt>Client profile</dt><dd>{scan.clientAttribution.profileId}</dd></div>
        <div><dt>Client station</dt><dd>{scan.clientAttribution.station}</dd></div>
        {scan.clientAttribution.servicePositionId && <div><dt>Service position</dt><dd>{scan.clientAttribution.servicePositionId}</dd></div>}
        <div><dt>Client association</dt><dd>{scan.clientAttribution.associationId} · revision {scan.clientAttribution.associationRevision}</dd></div>
      </>}
    </dl>
    {(scan.error || scan.receipt) && <p>{scan.error?.code ?? scan.receipt?.outcome.code} · {scan.error?.message ?? scan.receipt?.outcome.message}</p>}
    <details><summary>Original decoded payload</summary><pre className="reader-payload">{scan.rawPayload}</pre></details>
    <button disabled={busy} onClick={() => recover(scan)}>Recover original scan {scan.scanId.slice(0, 8)}</button>
  </details>;
}
export function ScannerHistory({ history, recover, busy }: {
  history: ReaderHistory; recover: (scan: ScannerAttempt) => void; busy: boolean;
}) {
  return <div className="reader-history">
    <details><summary>Current reader history · {history.current.length}</summary>
      {history.current.length ? history.current.map(scan => <Attempt key={scan.scanId} scan={scan} recover={recover} busy={busy} />)
        : <p className="subtle">No saved scanner presentations in this pairing.</p>}
    </details>
    <details><summary>Previous pairing · {history.previousPairings.length}</summary>
      <p className="subtle">These results retain their original run, reader, issuance, and operation.</p>
      {history.previousPairings.map(scan => <Attempt key={scan.scanId} scan={scan} recover={recover} busy={busy} />)}
    </details>
  </div>;
}
