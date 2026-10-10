import type { IssuedPass, ScannerAttempt, ScannerHistory, ScannerRoster, ScannerState } from "@airline/contracts/scanner";
import { OperationalContext, RequestError, StaleContextError, type ScannerClient, type ScannerConnection, type ScannerLaunch, type ScannerPresentation, type ScannerSocket } from "@airline/operational-client";
import type { ReaderOriginal } from "./reader-original";

function responseCode(failure: RequestError) {
  const response = failure.response;
  if (!response || typeof response !== "object" || !("error" in response)) return null;
  const error = response.error;
  return error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : null;
}

export class ReaderAccessEndedError extends Error {}
export type ReaderFault = Parameters<ScannerClient["fault"]>[3]["fault"];

export type ReaderView = {
  phase: "loading" | "ready" | "history-only" | "expired";
  connection: ScannerConnection;
  state: ScannerState | null;
  roster: ScannerRoster | null;
  loaded: IssuedPass | null;
  loadedPayload: string | null;
  selectedId: string;
  busy: boolean;
  error: string;
  presentation: ScannerPresentation | null;
  result: ScannerAttempt | null;
  lastPresentation: ScannerPresentation | null;
  scanStatus: "Sending" | "Outcome unknown" | "Not received" | null;
  history: ScannerHistory | null;
  historyProblem: string;
  recovering: readonly string[];
  faulting: readonly ReaderFault[];
  faultNotice: string;
};

/** Read lifetimes are independent from frozen issuance selection. */
export class ReaderController {
  private view: ReaderView = { phase: "loading", connection: "Disconnected", state: null, roster: null, loaded: null, loadedPayload: null, selectedId: "", busy: false, error: "", presentation: null, lastPresentation: null, result: null, scanStatus: null, history: null, historyProblem: "", recovering: [], faulting: [], faultNotice: "" };
  private listeners = new Set<() => void>();
  private socket: ScannerSocket | null = null;
  private disposed = false;
  private projection = 0;
  private rosterRequest = 0;
  private passRequest = 0;
  private stateRequest = 0;
  private stateVersion = 0;
  private retired = false;
  private historyRequest = 0;
  private historyVersion = 0;
  private known = new Map<string, ScannerAttempt>();
  private recoveryRequests = new Map<string, number>();
  private faultRequests = new Map<ReaderFault, number>();
  private accessRequest = 0;
  private readonly submission: OperationalContext;
  private presentationVersion = 0;
  private feedbackRequest = 0;
  private recoveryPointer: Pick<ScannerPresentation, "scanId" | "pairingId" | "armId"> | null = null;
  constructor(readonly launch: ScannerLaunch, private readonly client: ScannerClient, private readonly context: OperationalContext, private readonly verifyAccess: (signal: AbortSignal) => Promise<boolean>, private readonly original: ReaderOriginal, readonly facilitator: boolean) {
    this.submission = new OperationalContext(context.capture().context);
  }
  snapshot = () => this.view;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<ReaderView>) {
    if (this.disposed) return;
    this.view = { ...this.view, ...patch };
    for (const listener of this.listeners) listener();
  }
  private current(projection = this.projection) { return !this.disposed && this.view.phase !== "expired" && projection === this.projection; }
  private currentSubmission(projection = this.projection) { return this.current(projection) && !this.retired; }
  private failed(failure: unknown) {
    if (this.disposed || failure instanceof StaleContextError) return;
    if (failure instanceof RequestError && [401, 403].includes(failure.status)) this.expire();
    else if (failure instanceof RequestError && ["MODULE_WITHDRAWN", "MODULE_UNAVAILABLE"].includes(responseCode(failure) ?? "")) this.retireSubmission();
    else this.publish({ error: failure instanceof Error ? failure.message : "The reader request could not be completed." });
  }
  private retireSubmission() {
    if (this.retired || !this.current()) return;
    this.retired = true; this.projection++; this.socket?.close(); this.submission.close();
    this.publish({ phase: "history-only", connection: "Pairing unavailable", roster: null, loaded: null, loadedPayload: null, selectedId: "", busy: false, faulting: [], faultNotice: "",
      state: this.view.state ? { ...this.view.state, armed: false, canScan: false } : null,
      error: "New reader input is unavailable. Exact Original history and recovery remain subject to current original-run access." });
  }
  private updateState(next: ScannerState) {
    if (!this.current()) return;
    if (next.pairing?.id !== this.launch.pairingId || next.pairing.runId !== this.launch.runId || next.pairing.workspaceId !== this.launch.workspaceId || next.pairing.actorId !== this.context.capture().context.actorId) { this.expire(); return; }
    const active = next.pairing.status === "active";
    if (this.retired && active) return;
    if (this.view.state && next.gateContextId === this.view.state.gateContextId && next.armVersion < this.view.state.armVersion) return;
    this.stateVersion++;
    if (!active) this.retireSubmission();
    this.publish({ phase: this.retired ? "history-only" : "ready", state: next, ...(!active ? { roster: null, loaded: null, loadedPayload: null, selectedId: "", busy: false } : {}) });
  }
  private updateResult(scan: ScannerAttempt) {
    const original = this.view.presentation;
    if (!this.current() || !original || scan.scanId !== original.scanId || scan.pairingId !== original.pairingId || scan.armId !== original.armId || scan.rawPayload !== original.rawPayload || scan.runId !== this.launch.runId || scan.actorId !== this.context.capture().context.actorId) return;
    const terminal = scan.status === "boarded" || scan.status === "rejected";
    const rank = { received: 1, validating: 2, "outcome-unknown": 3, boarded: 4, rejected: 4 };
    if (this.view.result && rank[scan.status] < rank[this.view.result.status]) return;
    if (terminal) this.original.complete(original);
    this.publish({ result: scan, scanStatus: null, ...(terminal ? { presentation: null } : {}) });
  }
  private retainResult(scan: ScannerAttempt) {
    if (!this.current() || scan.runId !== this.launch.runId || scan.actorId !== this.context.capture().context.actorId) return;
    const previous = this.known.get(scan.scanId);
    if (previous && ["boarded", "rejected"].includes(previous.status) && !["boarded", "rejected"].includes(scan.status)) return;
    this.known.set(scan.scanId, scan); this.historyVersion++;
    const history = this.view.history ?? { current: [], previousPairings: [] };
    const current = history.current.filter(row => row.scanId !== scan.scanId), previousPairings = history.previousPairings.filter(row => row.scanId !== scan.scanId);
    (scan.pairingId === this.launch.pairingId ? current : previousPairings).unshift(scan);
    this.publish({ history: { current, previousPairings } });
  }
  async start(ready: boolean) {
    const restored = this.original.restore();
    this.recoveryPointer = restored.pointer;
    if (restored.pending?.pairingId === this.launch.pairingId) this.publish({ presentation: restored.pending, lastPresentation: restored.pending, scanStatus: "Outcome unknown" });
    if (!ready) this.retireSubmission();
    else {
      const projection = this.projection, version = this.stateVersion;
      try {
        const initial = await this.client.state(this.submission.capture(), this.launch.runId, { pairingId: this.launch.pairingId });
        if (this.currentSubmission(projection) && version === this.stateVersion) this.updateState(initial);
      } catch (failure) { if (this.currentSubmission(projection)) this.failed(failure); }
    }
    if (!this.current()) return;
    if (this.currentSubmission()) this.socket = this.client.socket(this.submission.capture(), this.launch.runId, { role: "emulator", pairingId: this.launch.pairingId, token: this.launch.token }, {
      connection: connection => {
        this.publish({ connection });
        if (connection === "Connected") { void this.refreshRoster(); void this.refreshHistory(); }
      },
      frame: frame => {
        if (!this.current()) return;
        if (frame.type === "state") { this.updateState(frame.state); void this.refreshRoster(); }
        else if (frame.type === "scan") { this.updateResult(frame.scan); this.retainResult(frame.scan); }
        else if (frame.type === "roster-changed") void this.refreshRoster();
        else if (frame.type === "error" && (!frame.scanId || frame.scanId === this.view.presentation?.scanId)) this.publish({ error: `${frame.error.code}: ${frame.error.message}`, ...(frame.scanId === this.view.presentation?.scanId ? { scanStatus: "Outcome unknown" } : {}) });
      },
      disconnected: () => { if (this.view.presentation) this.publish({ scanStatus: "Outcome unknown" }); void this.checkAccess(); },
    });
    await Promise.all([this.refreshRoster(), this.refreshHistory()]);
  }
  async checkAccess() {
    if (!this.current()) return;
    const request = ++this.accessRequest;
    try {
      const ready = await this.verifyAccess(this.context.capture().signal);
      if (!this.current() || request !== this.accessRequest) return;
      if (!ready) this.retireSubmission(); else if (this.currentSubmission()) await this.refreshState();
    } catch (failure) {
      if (this.current() && request === this.accessRequest) {
        if (failure instanceof ReaderAccessEndedError) this.expire();
        else this.failed(failure);
      }
    }
  }
  async refreshState() {
    if (!this.currentSubmission()) return;
    const projection = this.projection, request = ++this.stateRequest, version = this.stateVersion;
    try {
      const state = await this.client.state(this.submission.capture(), this.launch.runId, { pairingId: this.launch.pairingId });
      if (this.current(projection) && request === this.stateRequest && version === this.stateVersion) this.updateState(state);
    } catch (failure) { if (this.current(projection) && request === this.stateRequest) this.failed(failure); }
  }
  async refreshRoster() {
    if (!this.current() || this.retired) return;
    const projection = this.projection, request = ++this.rosterRequest;
    try {
      const roster = await this.client.roster(this.submission.capture(), this.launch.runId, this.launch.pairingId);
      if (this.current(projection) && !this.retired && request === this.rosterRequest && roster.pairing.status === "active" && roster.pairing.id === this.launch.pairingId) this.publish({ roster });
    } catch (failure) { if (this.current(projection) && request === this.rosterRequest) this.failed(failure); }
  }
  async refreshHistory() {
    if (!this.current()) return;
    const request = ++this.historyRequest, version = this.historyVersion;
    try {
      const history = await this.client.history(this.context.capture(), this.launch.runId, this.launch.pairingId);
      if (this.current() && request === this.historyRequest && version === this.historyVersion) {
        const retain = (scan: ScannerAttempt) => {
          const known = this.known.get(scan.scanId);
          return known && ["boarded", "rejected"].includes(known.status) ? known : scan;
        };
        const next = { current: history.current.map(retain), previousPairings: history.previousPairings.map(retain) };
        this.publish({ history: next, historyProblem: "" });
        // A sanitized pointer may display only freshly authorized service facts.
        // It never supplies old raw bytes or revives an input credential.
        if (!this.view.lastPresentation && this.recoveryPointer) {
          const pointer = this.recoveryPointer;
          const scan = [...next.current, ...next.previousPairings].find(row => row.scanId === pointer.scanId && row.pairingId === pointer.pairingId && row.armId === pointer.armId && row.runId === this.launch.runId && row.actorId === this.context.capture().context.actorId);
          if (scan) {
            const presentation = { scanId: scan.scanId, pairingId: scan.pairingId, armId: scan.armId, rawPayload: scan.rawPayload };
            this.publish({ lastPresentation: presentation, result: scan, scanStatus: null, ...(!["boarded", "rejected"].includes(scan.status) ? { presentation } : {}) });
            if (["boarded", "rejected"].includes(scan.status)) this.original.complete(presentation);
          }
        }
      }
    } catch (failure) {
      if (this.current() && request === this.historyRequest) {
        if (failure instanceof RequestError && [401, 403].includes(failure.status)) this.expire();
        else this.publish({ historyProblem: failure instanceof Error ? failure.message : "Scanner history could not be refreshed." });
      }
    }
  }
  async recover(presentation: ScannerPresentation) {
    if (!this.current()) return;
    const request = (this.recoveryRequests.get(presentation.scanId) ?? 0) + 1;
    const version = this.presentationVersion, feedback = ++this.feedbackRequest, pending = this.view.presentation;
    const selectFeedback = !pending || pending.scanId === presentation.scanId && pending.pairingId === presentation.pairingId && pending.armId === presentation.armId && pending.rawPayload === presentation.rawPayload;
    this.recoveryRequests.set(presentation.scanId, request);
    this.publish({ recovering: [...new Set([...this.view.recovering, presentation.scanId])], historyProblem: "" });
    try {
      const recovered = await this.client.recover(this.context.capture(), this.launch.runId, presentation);
      if (!this.current() || this.recoveryRequests.get(presentation.scanId) !== request) return;
      if (recovered.admission === "not-received" ? recovered.scanId !== presentation.scanId : recovered.scan.scanId !== presentation.scanId || recovered.scan.pairingId !== presentation.pairingId || recovered.scan.armId !== presentation.armId || recovered.scan.rawPayload !== presentation.rawPayload || recovered.scan.runId !== this.launch.runId || recovered.scan.actorId !== this.context.capture().context.actorId) throw Error("The recovery reply does not match this exact Original presentation.");
      if (recovered.admission === "admitted") {
        this.retainResult(recovered.scan); this.updateResult(recovered.scan);
        // An explicit history selection owns feedback only while no newer
        // presentation or later selection has taken that place.
        if (selectFeedback && !this.view.presentation && version === this.presentationVersion && feedback === this.feedbackRequest) {
          const scan = this.known.get(presentation.scanId) ?? recovered.scan, terminal = ["boarded", "rejected"].includes(scan.status);
          if (terminal) this.original.complete(presentation);
          this.publish({ lastPresentation: presentation, result: scan, scanStatus: null, ...(!terminal ? { presentation } : {}) });
        }
      }
      else if (this.view.presentation?.scanId === presentation.scanId) { this.original.complete(presentation); this.publish({ presentation: null, result: null, scanStatus: "Not received" }); }
      void this.refreshState();
    } catch (failure) {
      if (this.current() && this.recoveryRequests.get(presentation.scanId) === request) {
        if (failure instanceof RequestError && [401, 403].includes(failure.status)) this.expire();
        else this.publish({ historyProblem: failure instanceof Error ? failure.message : "The exact original could not be recovered." });
      }
    } finally {
      if (this.current() && this.recoveryRequests.get(presentation.scanId) === request) this.publish({ recovering: this.view.recovering.filter(id => id !== presentation.scanId) });
    }
  }
  async load(passengerLegId: string) {
    if (!this.current() || this.retired) return;
    const projection = this.projection, request = ++this.passRequest;
    this.publish({ busy: true, selectedId: passengerLegId, error: "" });
    try {
      const loaded = await this.client.pass(this.submission.capture(), this.launch.runId, this.launch.pairingId, passengerLegId);
      if (this.current(projection) && !this.retired && request === this.passRequest && loaded.runId === this.launch.runId && loaded.passengerLegId === passengerLegId) this.publish({ loaded, loadedPayload: loaded.rawPayload });
    } catch (failure) { if (this.current(projection) && request === this.passRequest) this.failed(failure); }
    finally { if (this.current(projection) && request === this.passRequest) this.publish({ busy: false }); }
  }
  async fault(fault: ReaderFault) {
    if (!this.currentSubmission() || !this.facilitator) return;
    const projection = this.projection, request = (this.faultRequests.get(fault) ?? 0) + 1;
    this.faultRequests.set(fault, request);
    const selection = fault === "lost-reply" ? null : ++this.passRequest;
    this.publish({ faulting: [...new Set([...this.view.faulting, fault])], ...(selection !== null ? { busy: false } : {}), error: "", faultNotice: "" });
    try {
      const reply = await this.client.fault(this.submission.capture(), this.launch.runId, this.launch.pairingId, { fault, ...(fault === "outdated-pass" && this.view.selectedId ? { passengerLegId: this.view.selectedId } : {}) });
      if (!this.currentSubmission(projection) || this.faultRequests.get(fault) !== request) return;
      if ("rawPayload" in reply) {
        if (selection !== this.passRequest) return;
        if (reply.issuedPass && reply.issuedPass.runId !== this.launch.runId) { this.expire(); return; }
        this.publish({ loaded: reply.issuedPass, loadedPayload: reply.rawPayload });
      } else this.publish({ faultNotice: "The next committed boarding reply will be hidden. Recover its exact Original before scanning again." });
    } catch (failure) {
      if (this.currentSubmission(projection) && this.faultRequests.get(fault) === request && (selection === null || selection === this.passRequest)) this.failed(failure);
    } finally {
      if (this.currentSubmission(projection) && this.faultRequests.get(fault) === request) this.publish({ faulting: this.view.faulting.filter(kind => kind !== fault) });
    }
  }
  scan() {
    const state = this.view.state, rawPayload = this.view.loadedPayload;
    if (!this.current() || this.retired || this.view.connection !== "Connected" || !state?.canScan || !state.armId || rawPayload === null || this.view.presentation) return;
    const presentation: ScannerPresentation = { pairingId: this.launch.pairingId, scanId: crypto.randomUUID(), armId: state.armId, rawPayload };
    try { this.original.remember(presentation); }
    catch { this.publish({ error: "The original presentation could not be retained in this browser. No scan was sent." }); return; }
    this.presentationVersion++;
    this.publish({ presentation, lastPresentation: presentation, result: null, scanStatus: "Sending", error: "" });
    if (!this.socket?.send(presentation)) this.publish({ scanStatus: "Outcome unknown" });
  }
  expire() {
    this.original.redact();
    this.projection++; this.socket?.close(); this.submission.close(); this.context.close(); this.known.clear();
    this.publish({ phase: "expired", connection: "Pairing unavailable", state: null, roster: null, loaded: null, loadedPayload: null, selectedId: "", busy: false, faulting: [], faultNotice: "", result: null, presentation: null, lastPresentation: null, scanStatus: null, history: null, recovering: [], error: "Reader access expired. Return to an authorized Gate context. Original recovery requires current original-run access." });
  }
  dispose() { this.disposed = true; this.projection++; this.socket?.close(); this.submission.close(); this.context.close(); this.listeners.clear(); }
}
