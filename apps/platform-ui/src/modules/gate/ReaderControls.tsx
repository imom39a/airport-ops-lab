import type { ReactNode } from "react";
import { Disclosure, Button, Notice, Panel, StatusBadge } from "@airline/ui";
import { scannerReason } from "@airline/operational-client";
import type { ScannerAttempt } from "@airline/contracts/scanner";
import type { GateReaderController, GateReaderFrame } from "./reader-controller";
import { ScannerAttemptDetails } from "../../scanner/ScannerFeedback";
import styles from "./Gate.module.css";

function result(scan: ScannerAttempt, compact = false) {
  const reason = scan.error?.code ?? scan.receipt?.outcome.code;
  return <><strong>{scan.status === "boarded" ? "Boarding completed" : scan.status === "rejected" ? "Review required" : scan.status === "outcome-unknown" ? "Result not confirmed" : scan.status === "validating" ? "Validating" : "Checking boarding pass"}</strong>{scan.issuedPass && <p>{scan.issuedPass.passenger.givenName} {scan.issuedPass.passenger.familyName} · {scan.issuedPass.flight.displayFlight} · seat {scan.issuedPass.seat}</p>}{(!compact || scan.status !== "boarded") && <p>{reason === "DOCUMENT_OUTDATED" ? "Boarding pass outdated" : scan.error?.message ?? scan.receipt?.outcome.message}</p>}{!compact && <small className={styles.secondary}>Scan {scan.scanId}{scan.operationId ? ` · Original ${scan.operationId}` : ""}</small>}</>;
}
export type GateReaderControlsModel = Pick<GateReaderController, "launch" | "arm" | "pause" | "needsPause" | "recover">;
export function ReaderControls({ reader, frame, flightId, active, readOnly, reconnect, embedded = false, scanInput }: { reader: GateReaderControlsModel | null; frame: GateReaderFrame; flightId: string; active: boolean; readOnly: boolean; reconnect: () => void; embedded?: boolean; scanInput?: ReactNode }) {
  const state = frame.state, pairing = state?.pairing ?? frame.retainedPairing, matching = state?.pairing?.flightLegId === flightId && state.pairing.status === "active";
  const armed = !!state?.armed && matching;
  const receiving = armed && state?.canScan && active && frame.connection === "Connected";
  const manageDisabled = readOnly || !reader || !frame.enrollment || frame.busy || frame.connection !== "Connected";
  const recoverable = (scan: ScannerAttempt) => ["received", "validating", "outcome-unknown"].includes(scan.status);
  const management = <div className={styles.actions}><Button variant="secondary" disabled={manageDisabled || !!frame.retainedPairing} onClick={() => reader?.launch(false)}>Open emulator</Button>{pairing && <Button variant="secondary" disabled={manageDisabled} onClick={() => reader?.launch(true)}>Replace emulator</Button>}{frame.error && <Button variant="secondary" disabled={readOnly || frame.busy} onClick={reconnect}>Connect reader again</Button>}</div>;
  return <Panel title="Paired boarding pass reader" className={embedded ? styles.readerEmbedded : styles.readerPanel}>
    <div className={styles.readerState}><StatusBadge tone={receiving ? "success" : armed ? "warning" : "neutral"}>{receiving ? `Reader Armed · ${pairing?.flight.gate ?? "Unbound"}` : armed ? "Reader Armed · Input paused" : "Reader Paused"}</StatusBadge><div className={styles.actions}><Button disabled={manageDisabled || !active || !matching || !state?.emulatorOnline || state?.armed || reader?.needsPause()} onClick={() => void reader?.arm()}>Arm reader</Button><Button variant="secondary" disabled={!reader || !frame.enrollment || frame.busy} onClick={() => void reader?.pause()}>Pause reader</Button></div></div>
    {!pairing && management}
    {scanInput}
    {state?.reason && <p className={styles.secondary}>{scannerReason(state.reason)}</p>}
    {state?.unresolvedScanId && <Notice tone="warning" title="Original scan unresolved">New input stays paused. Recover the exact original before presenting another pass.</Notice>}
    {frame.error && <Notice tone="warning" title="Reader requires review">{frame.error}</Notice>}
    {frame.result && <div role="status" aria-label="Latest reader result" className={`${styles.result} ${styles.readerResult}`} data-outcome={frame.result.status}><p className={styles.secondary}>Last paired-reader result · {new Date(frame.result.admittedAt).toISOString().slice(11, 19)} UTC</p>{result(frame.result, embedded)}{recoverable(frame.result) && <Button variant="secondary" disabled={frame.busy} onClick={() => void reader?.recover(frame.result!)}>Recover original scan</Button>}</div>}
    <Disclosure aria-label="Reader setup and scan history" className={styles.support} summary="Reader setup and scan history"><div className={styles.supportBody} role="region" aria-label="Paired reader scan histories" tabIndex={0}>
      <div className={styles.actions}><span>{frame.connection === "Connected" ? "Gate connected" : frame.connection}</span><span>{state?.emulatorOnline ? "Emulator connected" : "Emulator offline"}</span></div>
      {pairing && <><p>{pairing.flight.displayFlight} · {pairing.flight.originDate} · {pairing.readerId}</p>{management}</>}
      {frame.result && <ScannerAttemptDetails scan={frame.result} />}
      {[{ title: "Current pairing scans", rows: frame.history.current }, { title: "Previous pairing scans", rows: frame.history.previousPairings }].map(group => group.rows.length ? <Disclosure key={group.title} aria-label={group.title} summary={<>{group.title} · {group.rows.length}</>}><ol className={styles.history}>{group.rows.map(scan => <li key={scan.scanId}><section aria-label={`Original scan ${scan.scanId}`}>{result(scan)}<ScannerAttemptDetails scan={scan} /><Button variant="secondary" disabled={!reader || frame.busy} onClick={() => void reader?.recover(scan)}>Recover original scan</Button></section></li>)}</ol></Disclosure> : null)}
    </div></Disclosure>
  </Panel>;
}
