import { useEffect, useState, useSyncExternalStore } from "react";
import { Disclosure, Button, Notice, Panel, Spinner, StatusBadge, Table } from "@airline/ui";
import { createOperationalTransport, createScannerClient, OperationalContext, readScannerLaunch, scannerReason } from "@airline/operational-client";
import { PlatformError, productApi, demoApi } from "../platform/api";
import { ReaderAccessEndedError, ReaderController } from "./reader-controller";
import { ReaderOriginal } from "./reader-original";
import { ScannerFeedback } from "./ScannerFeedback";
import { ScannerHistory } from "./ScannerHistory";
import { ScannerFaults } from "./ScannerFaults";
import styles from "./Scanner.module.css";

export type ScannerReaderModel = Pick<ReaderController, "subscribe" | "snapshot" | "launch" | "facilitator" | "load" | "scan" | "recover" | "fault" | "refreshHistory">;
export function ScannerReaderView({ controller, returnToGate = () => window.opener?.focus() }: { controller: ScannerReaderModel; returnToGate?: () => void }) {
  const view = useSyncExternalStore(controller.subscribe, controller.snapshot), pairing = view.state?.pairing, pass = view.loaded, pending = view.presentation;
  const live = view.roster?.passengers.find(row => row.passengerLegId === pass?.passengerLegId);
  const newer = !!pass && !!live?.currentIssuedReference && live.currentIssuedReference !== pass.issuedReference;
  const revoked = view.phase === "expired" || view.phase === "history-only" || pairing?.status !== "active";
  return <main className={styles.reader}>
    <header className={styles.heading}><div><p>SYNTHETIC BOARDING DOCUMENTS · {controller.launch.realm === "demo" ? "Demo reader" : "Named reader"}</p><h1>Gate reader emulator</h1></div><Button variant="secondary" onClick={returnToGate}>Return to Gate</Button></header>
    <Panel title="Paired reader context" aria-label="Paired reader context"><div className={styles.facts}>
      <div><strong>{pairing?.flight.displayFlight ?? "Pairing unavailable"}</strong><p>{pairing?.flight.originDate} · {pairing?.flight.departureStation} → {pairing?.flight.arrivalStation} · gate {pairing?.flight.gate}</p></div>
      <div><StatusBadge tone={view.connection === "Connected" ? "success" : "warning"}>{view.connection}</StatusBadge><p>{view.state?.armed ? "Armed" : "Paused"} · {view.state?.gateOnline ? "Gate online" : "Gate offline"}</p></div>
      <div>Reader {pairing?.readerId ?? "—"}<p>Desk {pairing?.workstationId ?? "—"}</p></div>
    </div></Panel>
    {view.state?.reason && <Notice title={scannerReason(view.state.reason) ?? "Reader paused"} />}
    {view.error && <Notice tone="danger" title={view.error} />}
    <div className={styles.grid}>
      <Panel title="Paired flight roster" description={`${view.roster?.passengers.length ?? 0} synthetic travellers`}>
        <Table caption="Paired flight roster" regionClassName={styles.roster}><thead><tr><th>Traveller</th><th>Live seat</th><th>Check-in</th><th>Boarding</th><th>Issued pass</th></tr></thead><tbody>
          {view.roster?.passengers.map(person => <tr key={person.passengerLegId} aria-selected={person.passengerLegId === view.selectedId}>
            <td>{person.passengerName}{person.holdReason && <p>{person.holdReason}</p>}</td><td>{person.seat ?? "—"}</td><td>{person.accepted ? "Accepted" : "Not accepted"}</td><td>{person.boarded ? "Boarded" : "Not boarded"}</td>
            <td>{person.currentIssuedReference ? <Button variant="secondary" disabled={revoked} loading={view.busy && person.passengerLegId === view.selectedId} aria-label={`Load pass for ${person.passengerName}, seat ${person.seat ?? "unassigned"}`} onClick={() => void controller.load(person.passengerLegId)}>Load pass</Button> : "No pass issued"}</td>
          </tr>)}
        </tbody></Table>
      </Panel>
      <Panel title="Loaded boarding pass" aria-label="Loaded boarding pass">
        {pass ? <>
          <strong className={styles.name}>{pass.passenger.givenName} {pass.passenger.familyName}</strong>
          <dl className={styles.facts}>
            <div><dt>Flight</dt><dd>{pass.flight.displayFlight} · {pass.flight.originDate}</dd></div><div><dt>Route</dt><dd>{pass.flight.departureStation} → {pass.flight.arrivalStation}</dd></div>
            <div><dt>Issued seat</dt><dd aria-label="Loaded seat">{pass.seat}</dd></div><div><dt>Issued at</dt><dd>{pass.issuedAt}</dd></div><div><dt>Document revision</dt><dd>{pass.documentRevision}</dd></div><div><dt>Issued pass reference</dt><dd aria-label="Loaded issuance">{pass.issuedReference}</dd></div>
          </dl>
          {pass.barcode ? <img className={styles.barcode} src={pass.barcode.dataUrl} alt="PDF417 for loaded boarding pass" /> : <Notice title="PDF417 image unavailable for this issuance" />}
          <p>{pass.profile} · one synthetic passenger and operating leg</p>
          {live && <p>Live status · {live.accepted ? "Accepted" : "Not accepted"} · {live.boarded ? "Boarded" : "Not boarded"} · seat {live.seat ?? "—"}</p>}
          {newer && <Notice title="Newer pass available">The loaded issuance and barcode remain unchanged.<Button variant="secondary" disabled={revoked} onClick={() => void controller.load(pass.passengerLegId)}>Load latest</Button></Notice>}
          <Disclosure summary={<>Loaded decoded payload</>}><pre className={styles.exact} aria-label="Loaded decoded payload">{pass.rawPayload}</pre></Disclosure>
        </> : view.loadedPayload !== null ? <><Notice title="Decoded input sample">No issued pass or PDF417 image accompanies this controlled payload.</Notice><pre className={styles.exact} aria-label="Loaded decoded payload">{view.loadedPayload}</pre></> : <p>Load an existing pass from the roster. Check-in issues passes in the employee workstation.</p>}
        <Button disabled={revoked || view.connection !== "Connected" || view.loadedPayload === null || !view.state?.canScan || !!view.presentation} onClick={() => controller.scan()}>Scan loaded pass</Button>
        <ScannerFeedback presentation={view.lastPresentation} attempt={view.result} localStatus={view.scanStatus} />
        {pending && <Button variant="secondary" loading={view.recovering.includes(pending.scanId)} onClick={() => void controller.recover(pending)}>Recover original presentation</Button>}
      </Panel>
    </div>
    {controller.facilitator && view.phase !== "expired" && <ScannerFaults disabled={revoked} loading={view.faulting} notice={view.faultNotice} onFault={fault => void controller.fault(fault)} />}
    {view.phase !== "expired" && <ScannerHistory history={view.history} problem={view.historyProblem} recovering={view.recovering} onRefresh={() => void controller.refreshHistory()} onRecover={presentation => void controller.recover(presentation)} />}
  </main>;
}

/** A bounded route outside the workspace Shell. It restores only its declared realm. */
export function ScannerDocument() {
  const [controller, setController] = useState<ReaderController | null>(null), [error, setError] = useState("");
  useEffect(() => {
    let alive = true, current: ReaderController | null = null, restoring: OperationalContext | null = null;
    const abort = new AbortController();
    async function open() {
      const launch = readScannerLaunch(new URLSearchParams(window.location.search));
      const api = launch.realm === "demo" ? demoApi : productApi;
      const bootstrap = await api.bootstrap(abort.signal), admission = await api.module(launch.workspaceId, "gate", abort.signal);
      if (!admission.module.authorized || admission.workspace.id !== launch.workspaceId) throw Error("Gate reader access is unavailable in this workspace.");
      const workspace = admission.workspace;
      const context = new OperationalContext({ realm: launch.realm, actorId: bootstrap.identity.actorId, credentialReference: bootstrap.csrfToken, tenantId: workspace.tenantId, workspaceId: workspace.id, runId: launch.runId, installationId: null, sourceGeneration: workspace.sourceGeneration, visibilityVersion: workspace.visibilityVersion, moduleId: "gate" });
      restoring = context;
      const transport = createOperationalTransport({ realm: launch.realm, demoNamespace: "platform", csrfToken: () => bootstrap.csrfToken }), client = createScannerClient(transport);
      const original = await ReaderOriginal.open(window.sessionStorage, context.capture().context, launch);
      if (!alive || abort.signal.aborted) { context.close(); return; }
      current = new ReaderController(launch, client, context, async signal => {
        try {
          const next = await api.bootstrap(signal), scope = next.workspaces.find(row => row.id === workspace.id && row.tenantId === workspace.tenantId), gate = scope?.modules.find(module => module.id === "gate");
          if (next.identity.actorId !== bootstrap.identity.actorId || next.csrfToken !== bootstrap.csrfToken || !scope || scope.sourceGeneration !== workspace.sourceGeneration || scope.visibilityVersion !== workspace.visibilityVersion || !gate?.authorized) throw new ReaderAccessEndedError("The original reader credential or workspace access ended.");
          return gate.status === "ready";
        } catch (failure) {
          if (failure instanceof PlatformError && [401, 403].includes(failure.status)) throw new ReaderAccessEndedError(failure.message);
          throw failure;
        }
      }, original, workspace.role === "facilitator");
      if (!alive) { current.dispose(); return; }
      setController(current);
      await current.start(admission.module.status === "ready");
    }
    void open().catch(failure => { if (alive && !abort.signal.aborted) setError(failure instanceof Error ? failure.message : "Reader admission failed."); });
    const verify = () => { void current?.checkAccess(); };
    window.addEventListener("focus", verify);
    return () => { alive = false; abort.abort(); restoring?.close(); current?.dispose(); window.removeEventListener("focus", verify); };
  }, []);
  return controller ? <ScannerReaderView controller={controller} /> : <main className={styles.reader}>{error ? <Notice tone="danger" title={error} /> : <Spinner label="Restoring the exact reader pairing" />}</main>;
}
