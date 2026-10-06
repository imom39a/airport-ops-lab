import { ScanLine } from "lucide-react";
import { ScannerHistory, ScannerResult } from "./ScannerFeedback";
import { readerReason, type GateReader } from "./scanner-client";

export function GateReaderControls({ reader, active, flightId, ready }: {
  reader: GateReader; active: boolean; flightId: string; ready: boolean;
}) {
  const state = reader.state;
  const matching = state?.pairing?.flightLegId === flightId && state.pairing.status === "active";
  const result = reader.result;
  return <section className="paired-reader" aria-label="Paired boarding pass reader">
    <div className="reader-section-heading"><ScanLine size={17} /><h3>Boarding pass reader</h3></div>
    <div className="reader-indicators">
      <span>{reader.connection === "Connected" ? "Gate connected" : reader.connection}</span>
      <span>{state?.emulatorOnline ? "Emulator connected" : "Emulator offline"}</span>
      <strong>{state?.armed && matching ? "Armed" : "Paused"}</strong>
    </div>
    {state?.pairing && <small className="reader-context-id">{state.pairing.flight.displayFlight} · {state.pairing.flight.originDate} · {state.pairing.readerId}</small>}
    <div className="reader-management">
      <button disabled={reader.busy || !reader.context || reader.connection !== "Connected"} onClick={() => reader.launch(false)}>Open emulator</button>
      {state?.pairing && <button disabled={reader.busy || !reader.context || reader.connection !== "Connected"} onClick={() => reader.launch(true)}>Replace emulator</button>}
      <button className="primary" disabled={reader.busy || !active || !matching || !ready || reader.connection !== "Connected" || !!state?.armed}
        onClick={reader.arm}>Arm reader</button>
      <button disabled={reader.busy || !reader.context} onClick={() => void reader.pause()}>Pause reader</button>
      {(reader.context && reader.connection !== "Connected" || state?.reason === "GATE_CONTEXT_REVOKED" || !reader.context && reader.error) && <button disabled={reader.busy} onClick={reader.reconnect}>Connect reader again</button>}
    </div>
    {state?.unresolvedScanId && <p className="prerequisite">An original scan is unresolved. New Scan is paused; reader management and recovery remain available.</p>}
    {state?.reason && <p className="subtle">{readerReason(state.reason)}</p>}
    {reader.error && <p className="notice" role="alert">{reader.error}</p>}
    <ScannerResult result={result} recover={result && "pairingId" in result && ["received", "validating", "outcome-unknown"].includes(result.status)
      ? () => reader.recover(result) : undefined} busy={reader.busy} />
    <ScannerHistory history={reader.history} recover={reader.recover} busy={reader.busy} />
  </section>;
}
