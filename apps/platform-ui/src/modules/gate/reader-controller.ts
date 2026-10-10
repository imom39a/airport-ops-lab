import { createScannerClient, scannerLaunchURL, scannerAccessExpired, RequestError, type ScannerConnection, type ScannerEnrollment, type ScannerSocket, type OperationalTransport, StaleContextError, type NamingCapture } from "@airline/operational-client";
import type { ScannerAttempt, ScannerHistory, ScannerState, ScannerPairing } from "@airline/contracts/scanner";
import type { OperatingRuntimeController } from "../../runtime";

export interface GateReaderFrame {
  enrollment: ScannerEnrollment | null;
  state: ScannerState | null;
  retainedPairing: ScannerPairing | null;
  connection: ScannerConnection;
  history: ScannerHistory;
  result: ScannerAttempt | null;
  busy: boolean;
  error: string | null;
}
export const emptyReaderFrame: GateReaderFrame = { enrollment: null, state: null, retainedPairing: null, connection: "Disconnected", history: { current: [], previousPairings: [] }, result: null, busy: false, error: null };

type GateReaderOptions = { runtime: OperatingRuntimeController; transport: OperationalTransport; runId: string; flightId: string; workstationId: string; storage: Pick<Storage, "getItem" | "setItem">; captureNaming: () => Promise<NamingCapture | null> };

/** One admitted run owns each exact Gate reader through paused task navigation. */
export class GateReaderController {
  private frame: GateReaderFrame = emptyReaderFrame;
  private listeners = new Set<() => void>();
  private readonly resource;
  private readonly lease;
  private readonly client;
  private readonly historyKey;
  private socket: ScannerSocket | null = null;
  private closed = false;
  private stateVersion = 0;
  private historyRequest = 0;
  private pauseUnconfirmed = false;
  private resultTimeout: ReturnType<typeof setTimeout> | undefined;
  private targetFlightId: string;
  private viewActive = true;
  private viewVersion = 0;
  private previous: GateReaderController | null;
  private releasePrevious = () => {};
  constructor(private readonly options: GateReaderOptions & { previous?: GateReaderController; onClose?: () => void }) {
    this.targetFlightId = options.flightId;
    this.previous = options.previous ?? null;
    this.resource = options.runtime.resource("gate"); this.lease = this.resource.capture();
    this.client = createScannerClient(options.transport);
    const context = this.lease.context;
    this.historyKey = `airline-reader-pairing-v1:${context.realm}:${context.actorId}:${options.runId}:${options.workstationId}`;
    this.lease.signal.addEventListener("abort", this.close, { once: true });
    if (this.previous) {
      const previous = this.previous;
      const refreshPrevious = () => {
        const pairing = previous.snapshot().state?.pairing;
        this.publish({ retainedPairing: pairing?.status === "active" ? pairing : null });
      };
      this.releasePrevious = previous.subscribe(refreshPrevious);
      refreshPrevious();
    }
    void this.enroll();
  }
  snapshot = () => this.frame;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private current = () => !this.closed && this.lease.isCurrent() && this.lease.context.runId === this.options.runId;
  private publish(patch: Partial<GateReaderFrame>) { if (!this.current()) return; this.frame = { ...this.frame, ...patch }; for (const listener of this.listeners) listener(); }
  available = () => this.current();
  selectFlight(flightId: string) {
    if (this.targetFlightId !== flightId) ++this.viewVersion;
    this.targetFlightId = flightId; this.viewActive = true;
  }
  leave() {
    this.viewActive = false; ++this.viewVersion;
    if (!this.frame.state?.pairing) this.close();
    else if (this.needsPause()) void this.pause();
  }
  needsPause = () => this.pauseUnconfirmed || !!this.frame.state?.armed;
  private retirePrevious() {
    const previous = this.previous;
    this.previous = null; this.releasePrevious(); this.releasePrevious = () => {};
    this.publish({ retainedPairing: null }); previous?.close();
  }
  private failed(failure: unknown) {
    if (failure instanceof StaleContextError || !this.current()) return;
    if (failure instanceof RequestError && [401, 403, 404, 410].includes(failure.status)) { this.close(); return; }
    this.publish({ error: failure instanceof Error ? failure.message : "The current reader request could not be confirmed." });
  }
  private install(state: ScannerState) {
    if (!this.current() || state.gateContextId !== this.frame.enrollment?.gateContextId) return;
    if (state.reason === "GATE_CONTEXT_REVOKED") { this.close(); return; }
    if (this.frame.state && state.armVersion < this.frame.state.armVersion) return;
    const pairingChanged = this.frame.state?.pairing?.id !== state.pairing?.id;
    ++this.stateVersion;
    this.publish({ state, ...(pairingChanged ? { result: null } : {}) });
    if (state.pairing?.status === "active" && this.previous) this.retirePrevious();
    if (state.pairing) this.options.storage.setItem(this.historyKey, state.pairing.id);
  }
  private async enroll() {
    this.publish({ busy: true });
    try {
      const viewVersion = this.viewVersion, naming = await this.options.captureNaming();
      if (!this.viewActive || viewVersion !== this.viewVersion || !this.current()) throw new StaleContextError();
      const enrollment = await this.client.enroll(this.lease, this.options.runId, { workstationId: this.options.workstationId, gateInstanceId: crypto.randomUUID() }, naming);
      if (!this.current()) return;
      this.publish({ enrollment });
      this.socket = this.client.socket(this.lease, this.options.runId, { role: "gate", contextId: enrollment.gateContextId, token: enrollment.gateToken }, {
        connection: connection => this.publish({ connection }),
        frame: frame => {
          if (frame.type === "state") { this.install(frame.state); void this.refreshHistory(); }
          else if (frame.type === "scan" && frame.scan.runId === this.options.runId && frame.scan.actorId === this.lease.context.actorId && frame.scan.workstationId === this.options.workstationId && frame.scan.pairingId === this.frame.state?.pairing?.id) {
            if (!this.frame.state?.unresolvedScanId || this.frame.state.unresolvedScanId === frame.scan.scanId) this.installResult(frame.scan);
            void this.refreshHistory();
          } else if (frame.type === "error") {
            if (scannerAccessExpired(frame.error.code)) this.close(); else this.publish({ error: frame.error.message });
          }
        },
        disconnected: code => { if (code === 1008) this.close(); else void this.refresh().catch(failure => this.failed(failure)); },
      });
      await this.refresh();
    } catch (failure) { this.failed(failure); }
    finally { this.publish({ busy: false }); }
  }
  private installResult(result: ScannerAttempt) {
    clearTimeout(this.resultTimeout); this.publish({ result });
    if (["received", "validating"].includes(result.status)) this.resultTimeout = setTimeout(() => {
      if (this.frame.result?.scanId === result.scanId && ["received", "validating"].includes(this.frame.result.status)) this.publish({ result: { ...this.frame.result, status: "outcome-unknown" } });
    }, 4000);
  }
  private async refresh() {
    const enrollment = this.frame.enrollment, version = this.stateVersion;
    if (!enrollment || !this.current()) return;
    const state = await this.client.state(this.lease, this.options.runId, { gateContextId: enrollment.gateContextId });
    if (version === this.stateVersion) this.install(state);
    await this.refreshHistory();
  }
  private async refreshHistory() {
    const pairingId = this.frame.state?.pairing?.id ?? this.frame.retainedPairing?.id ?? this.options.storage.getItem(this.historyKey);
    if (!pairingId || !this.current()) return;
    const request = ++this.historyRequest, currentPairing = this.frame.state?.pairing?.id;
    try {
      const history = await this.client.history(this.lease, this.options.runId, pairingId);
      if (!this.current() || request !== this.historyRequest || currentPairing !== this.frame.state?.pairing?.id) return;
      this.publish({ history: currentPairing === pairingId ? history : { current: [], previousPairings: [...history.current, ...history.previousPairings] } });
    } catch (failure) { if (request === this.historyRequest) this.failed(failure); }
  }
  private async manage(action: () => Promise<void>) {
    if (!this.current() || this.frame.busy) return;
    this.publish({ busy: true, error: null });
    try { await action(); } catch (failure) { this.failed(failure); }
    finally { this.publish({ busy: false }); }
  }
  launch(replace: boolean) {
    if (!this.current() || !this.viewActive || !this.frame.enrollment || this.frame.busy) return;
    if (this.frame.retainedPairing && !replace) { this.publish({ error: "Use Replace emulator to leave the previous paused pairing." }); return; }
    const viewVersion = this.viewVersion, flightId = this.targetFlightId;
    const popup = window.open("about:blank", "_blank");
    if (!popup) { this.publish({ error: "Allow a new tab for this site, then open the emulator." }); return; }
    void this.manage(async () => {
      try {
        const naming = await this.options.captureNaming();
        if (!this.viewActive || viewVersion !== this.viewVersion || !this.current()) throw new StaleContextError();
        const reply = await this.client.pair(this.lease, this.options.runId, { gateContextId: this.frame.enrollment!.gateContextId, flightLegId: flightId, replace }, naming);
        if (!this.current() || !this.viewActive || viewVersion !== this.viewVersion) { popup.close(); return; }
        if (replace) this.retirePrevious();
        popup.location.replace(scannerLaunchURL({ realm: this.client.realm, workspaceId: reply.pairing.workspaceId, runId: this.options.runId, pairingId: reply.pairing.id, token: reply.emulatorToken }));
        await this.refresh();
      } catch (failure) { popup.close(); throw failure; }
    });
  }
  arm = () => this.manage(async () => {
    const state = this.frame.state, enrollment = this.frame.enrollment, version = this.stateVersion;
    if (!this.viewActive || !state?.pairing || state.pairing.flightLegId !== this.targetFlightId || !enrollment || this.pauseUnconfirmed) return;
    // A held or lost arm reply cannot let navigation bypass the service pause.
    // A matched reply resolves this fence; a lost reply requires explicit pause.
    this.pauseUnconfirmed = true;
    const reply = await this.client.arm(this.lease, this.options.runId, { gateContextId: enrollment.gateContextId, pairingId: state.pairing.id, armVersion: state.armVersion }, await this.options.captureNaming());
    if (version === this.stateVersion) this.install(reply);
    if (this.current()) this.pauseUnconfirmed = false;
  });
  pause = async () => {
    const enrollment = this.frame.enrollment;
    if (!enrollment) return !this.closed;
    if (!this.current() || this.frame.busy) return false;
    this.pauseUnconfirmed = true;
    const version = ++this.stateVersion;
    this.publish({ busy: true, error: null, ...(this.frame.state ? { state: { ...this.frame.state, armed: false, canScan: false, armId: null } } : {}) });
    try {
      // Retiring input must remain available independently of a new Naming
      // capture. The exact Gate context and credential still own this pause.
      const reply = await this.client.pause(this.lease, this.options.runId, { gateContextId: enrollment.gateContextId });
      if (!this.current()) return false;
      if (version === this.stateVersion) this.install(reply);
      this.pauseUnconfirmed = false; return true;
    } catch (failure) {
      this.failed(failure);
      this.publish({ error: "Reader pause was not confirmed. Keep Boarding open and try Pause reader again." });
      return false;
    } finally { this.publish({ busy: false }); }
  };
  recover = (scan: ScannerAttempt) => this.manage(async () => {
    const reply = await this.client.recover(this.lease, this.options.runId, { pairingId: scan.pairingId, scanId: scan.scanId, armId: scan.armId, rawPayload: scan.rawPayload });
    if (!this.current()) return;
    if (reply.admission === "admitted") this.installResult(reply.scan);
    await this.refresh();
  });
  close = () => {
    if (this.closed) return;
    if (this.frame.enrollment && this.lease.isCurrent()) void this.client.close(this.lease, this.options.runId, { gateContextId: this.frame.enrollment.gateContextId }).catch(() => {});
    this.closed = true; this.pauseUnconfirmed = false; this.socket?.close(); clearTimeout(this.resultTimeout);
    this.lease.signal.removeEventListener("abort", this.close); this.releasePrevious(); this.previous = null; this.resource.dispose();
    this.frame = { ...emptyReaderFrame, error: "Reader context ended. Return to an authorized Gate context and pair explicitly." };
    for (const listener of this.listeners) listener(); this.listeners.clear(); this.options.onClose?.();
  };
}


const readers = new WeakMap<OperatingRuntimeController, Map<string, { reader: GateReaderController; runId: string; release: () => void }>>();
export function gateReader(options: GateReaderOptions) {
  const entries = readers.get(options.runtime) ?? new Map<string, { reader: GateReaderController; runId: string; release: () => void }>();
  readers.set(options.runtime, entries);
  const key = JSON.stringify([options.runId, options.workstationId]), existing = entries.get(key);
  if (existing) { existing.reader.selectFlight(options.flightId); return existing.reader; }
  const previous = [...entries.values()].reverse().find(entry => entry.runId === options.runId && entry.reader.snapshot().state?.pairing?.status === "active")?.reader;
  let release = () => {};
  const reader = new GateReaderController({ ...options, previous, onClose: () => {
    // Keep the sanitized closed result until deliberate reconnection. A
    // temporary missing projection must not silently enroll after a crash.
    window.removeEventListener("pagehide", reader.close);
  } });
  entries.set(key, { reader, runId: options.runId, release: () => release() });
  release = options.runtime.ownModuleState("gate", () => { reader.close(); entries.delete(key); });
  window.addEventListener("pagehide", reader.close);
  return reader;
}

export function forgetGateReader(runtime: OperatingRuntimeController, runId: string, workstationId: string) {
  const entries = readers.get(runtime), key = JSON.stringify([runId, workstationId]), entry = entries?.get(key);
  if (!entry) return;
  entry.reader.close(); entry.release(); entries?.delete(key);
}
