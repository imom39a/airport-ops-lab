import type { ReactNode } from "react";
import { Disclosure, Button, Notice, Panel, StatusBadge, useDeveloperMode } from "@airline/ui";
import { scannerReason } from "@airline/operational-client";
import type { ScannerAttempt } from "@airline/contracts/scanner";
import type { GateReaderController, GateReaderFrame } from "./reader-controller";
import { ScannerAttemptDetails } from "../../scanner/ScannerFeedback";
import styles from "./Gate.module.css";
import { scanNextStep } from "./scan-next-step";

function result(scan: ScannerAttempt, compact = false, developer = true) {
  const reason = scan.error?.code ?? scan.receipt?.outcome.code;
  return <><strong>{scan.status === "boarded" ? "Boarded" : scan.status === "rejected" ? "Review required" : scan.status === "outcome-unknown" ? "Result not confirmed" : scan.status === "validating" ? "Validating" : "Checking boarding pass"}</strong>{scan.issuedPass && <p>{scan.issuedPass.passenger.givenName} {scan.issuedPass.passenger.familyName} · {scan.issuedPass.flight.displayFlight} · seat {scan.issuedPass.seat}</p>}{(!compact || scan.status !== "boarded") && <p>{reason === "DOCUMENT_OUTDATED" ? "Boarding pass outdated" : scan.error?.message ?? scan.receipt?.outcome.message}</p>}{scan.status === "rejected" && !developer && scanNextStep(reason) && <p className={styles.nextStepLine}>{scanNextStep(reason)}</p>}{!compact && developer && <small className={styles.secondary}>Scan {scan.scanId}{scan.operationId ? ` · Original ${scan.operationId}` : ""}</small>}</>;
}
export type GateReaderControlsModel = Pick<GateReaderController, "launch" | "arm" | "pause" | "needsPause" | "recover">;
export function ReaderControls({ reader, frame, flightId, active, readOnly, reconnect, embedded = false, scanInput }: { reader: GateReaderControlsModel | null; frame: GateReaderFrame; flightId: string; active: boolean; readOnly: boolean; reconnect: () => void; embedded?: boolean; scanInput?: ReactNode }) {
  const developer = useDeveloperMode();
  const state = frame.state, pairing = state?.pairing ?? frame.retainedPairing, matching = state?.pairing?.flightLegId === flightId && state.pairing.status === "active";
  const armed = !!state?.armed && matching;
  const receiving = armed && state?.canScan && active && frame.connection === "Connected";
  const manageDisabled = readOnly || !reader || !frame.enrollment || frame.busy || frame.connection !== "Connected";
  const recoverable = (scan: ScannerAttempt) => ["received", "validating", "outcome-unknown"].includes(scan.status);
  // After a reload the live result is gone but the service still holds the unresolved scan.
  // The agent recovers it from the retained history without Developer mode.
  const unresolvedScan = state?.unresolvedScanId ? [...frame.history.current, ...frame.history.previousPairings].find(scan => scan.scanId === state.unresolvedScanId) : undefined;
  const management = <div className={styles.actions}><Button variant="secondary" disabled={manageDisabled || !!frame.retainedPairing} onClick={() => reader?.launch(false)}>Open emulator</Button>{pairing && <Button variant="secondary" disabled={manageDisabled} onClick={() => reader?.launch(true)}>Replace emulator</Button>}{frame.error && <Button variant="secondary" disabled={readOnly || frame.busy} onClick={reconnect}>Connect reader again</Button>}</div>;
  return <Panel title={developer ? "Paired boarding pass reader" : "Boarding pass reader"} className={embedded ? styles.readerEmbedded : styles.readerPanel}>
    <div className={styles.readerState}>{developer ? <StatusBadge tone={receiving ? "success" : armed ? "warning" : "neutral"}>{receiving ? `Reader Armed · ${pairing?.flight.gate ?? "Unbound"}` : armed ? "Reader Armed · Input paused" : "Reader Paused"}</StatusBadge> : <span className={styles.secondary}>{!state?.emulatorOnline ? "Open the reader to scan this flight's boarding passes, or type a pass code in the field below." : receiving ? "The reader is scanning. Present a boarding pass in the reader window." : "The reader is paused. Select Arm reader to scan."}</span>}{!developer && !state?.emulatorOnline && <div className={styles.actions}><Button variant="secondary" disabled={manageDisabled} onClick={() => reader?.launch(!!pairing)}>{pairing ? "Open reader again" : "Open reader"}</Button></div>}{(developer || !!state?.emulatorOnline) && <div className={styles.actions}><Button disabled={manageDisabled || !active || !matching || !state?.emulatorOnline || state?.armed || reader?.needsPause()} onClick={() => void reader?.arm()}>Arm reader</Button><Button variant="secondary" disabled={!reader || !frame.enrollment || frame.busy} onClick={() => void reader?.pause()}>Pause reader</Button></div>}</div>
    {scanInput}
    {state?.reason && (developer || state.emulatorOnline) && <p className={styles.secondary}>{scannerReason(state.reason)}</p>}
    {state?.unresolvedScanId && <Notice tone="warning" title={developer ? "Original scan unresolved" : "The last scan did not confirm"} action={!developer && unresolvedScan && !(frame.result && recoverable(frame.result)) ? <Button variant="secondary" disabled={!reader || frame.busy} aria-label="Check again: last reader scan" onClick={() => void reader?.recover(unresolvedScan)}>Check again</Button> : undefined}>{developer ? "New input stays paused. Recover the exact original before presenting another pass." : "The reader is paused. Check the last scan again before the next pass."}</Notice>}
    {frame.error && (developer ? <Notice tone="warning" title="Reader requires review">{frame.error}</Notice> : !!pairing && <Notice tone="warning" title="Paired reader disconnected" action={<Button variant="secondary" disabled={readOnly || frame.busy} onClick={reconnect}>Connect reader again</Button>}>Scans from the paired reader are not arriving. You can still scan at this desk.</Notice>)}
    {frame.result && <div role="status" aria-label="Latest reader result" className={`${styles.result} ${styles.readerResult}`} data-outcome={frame.result.status}><p className={styles.secondary}>{developer ? `Last paired-reader result · ${new Date(frame.result.admittedAt).toISOString().slice(11, 19)} UTC` : "Last reader scan"}</p>{result(frame.result, embedded, developer)}{recoverable(frame.result) && <Button variant="secondary" disabled={frame.busy} aria-label={developer ? undefined : "Check again: last reader scan"} onClick={() => void reader?.recover(frame.result!)}>{developer ? "Recover original scan" : "Check again"}</Button>}</div>}
    {developer && <Disclosure aria-label="Reader setup and scan history" className={styles.support} summary="Reader setup and scan history"><div className={styles.supportBody} role="region" aria-label="Paired reader scan histories" tabIndex={0}>
      <div className={styles.actions}><span>{frame.connection === "Connected" ? "Gate connected" : frame.connection}</span><span>{state?.emulatorOnline ? "Emulator connected" : "Emulator offline"}</span></div>
      {pairing && <p>{pairing.flight.displayFlight} · {pairing.flight.originDate} · {pairing.readerId}</p>}{management}
      {frame.result && <ScannerAttemptDetails scan={frame.result} />}
      {[{ title: "Current pairing scans", rows: frame.history.current }, { title: "Previous pairing scans", rows: frame.history.previousPairings }].map(group => group.rows.length ? <Disclosure key={group.title} aria-label={group.title} summary={<>{group.title} · {group.rows.length}</>}><ol className={styles.history}>{group.rows.map(scan => <li key={scan.scanId}><section aria-label={`Original scan ${scan.scanId}`}>{result(scan)}<ScannerAttemptDetails scan={scan} /><Button variant="secondary" disabled={!reader || frame.busy} onClick={() => void reader?.recover(scan)}>Recover original scan</Button></section></li>)}</ol></Disclosure> : null)}
    </div></Disclosure>}
  </Panel>;
}
