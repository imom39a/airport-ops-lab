import { sourceFrameSchema, sourceStatusSchema, type SourceSnapshot } from "@airline/contracts";
import { createSourceClient, RequestError, type ContextLease, type OperationalTransport } from "@airline/operational-client";

type SourceFrame = { view: SourceSnapshot | null; witness: ContextLease | null };
const evidence = (view: SourceSnapshot) => JSON.stringify([
  view.generation, view.cursor, view.ready, view.connectionId, view.capabilities, view.canAdmin, view.canOperate,
  view.ingestionPaused, view.dispatchPaused, view.sourceHealth.state, view.sourceHealth.code, view.sourceHealth.stale,
  view.bindings.map(row => [row.capability, row.airline, row.station, row.connectionId, row.namespace, row.installation,
    row.configurationVersion, row.configurationFingerprint, row.mappingVersion, row.policyVersion,
    row.ready, row.available, row.dispatchPaused, row.health.state, row.health.code, row.freshness.stale]),
]);

/** Read-only source witness. It owns no run, command, draft or Original index. */
export class TrainingSource {
  private frame: SourceFrame = { view: null, witness: null };
  private listeners = new Set<() => void>();
  private readonly lifetime = new AbortController();
  private witness = new AbortController();
  private readonly parent: ContextLease;
  private readonly api: ReturnType<typeof createSourceClient>;
  private source: EventSource | undefined;
  private reconnect: ReturnType<typeof setTimeout> | undefined;
  private key = "";
  private closed = false;
  private started = false;
  constructor(private readonly options: { workspaceId: string; transport: OperationalTransport; capture(): ContextLease; refreshAccess(): Promise<void> }) {
    this.parent = options.capture(); this.api = createSourceClient(options.transport, options.workspaceId);
  }
  snapshot = () => this.frame;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private current = () => !this.closed && this.parent.isCurrent();
  private publish(frame: SourceFrame) { if (!this.current()) return; this.frame = frame; for (const listener of this.listeners) listener(); }
  private retire() {
    // Abort held callers before publishing any replacement source facts.
    this.witness.abort(); this.witness = new AbortController(); this.key = "";
    this.publish({ view: null, witness: null });
  }
  private install(view: SourceSnapshot) {
    if (!this.current()) return;
    if (view.workspaceId !== this.options.workspaceId) throw Error("The source observation belongs to another workspace.");
    const old = this.frame.view;
    if (old && (view.generation < old.generation || view.cursor.viewId === old.cursor.viewId && view.generation === old.generation && view.cursor.sequence < old.cursor.sequence)) return;
    if (old && view.cursor.viewId !== old.cursor.viewId) throw Error("The authorized source view changed.");
    const key = evidence(view);
    let witness = this.frame.witness;
    if (key !== this.key || !witness || witness.signal.aborted) {
      this.witness.abort(); this.witness = new AbortController(); this.key = key;
      const controller = this.witness;
      witness = { context: Object.freeze({ ...this.parent.context, runId: null, moduleId: "sources", sourceGeneration: view.generation }),
        signal: AbortSignal.any([this.parent.signal, this.lifetime.signal, controller.signal]), isCurrent: () => this.current() && !controller.signal.aborted };
    }
    this.publish({ view, witness });
  }
  private async read() {
    const lease: ContextLease = { context: this.parent.context, signal: AbortSignal.any([this.parent.signal, this.lifetime.signal]), isCurrent: this.current };
    try { this.install(await this.api.snapshot(lease)); }
    catch (failure) {
      if (!this.current()) return;
      this.retire();
      if (failure instanceof RequestError && [401, 403, 404, 409].includes(failure.status)) await this.options.refreshAccess();
    }
  }
  async start() {
    if (this.started || this.closed) return;
    this.started = true; this.parent.signal.addEventListener("abort", this.dispose, { once: true });
    if (!this.current()) { this.dispose(); return; }
    await this.read(); if (this.current()) this.connect();
  }
  private connect() {
    if (!this.current() || this.source) return;
    const source = new EventSource(this.api.events(), { withCredentials: true }); this.source = source;
    const current = () => this.current() && this.source === source;
    const recover = async () => {
      if (!current()) return;
      source.close(); this.source = undefined; this.retire();
      try { await this.options.refreshAccess(); } catch { /* A fresh public read decides whether observations may return. */ }
      if (!this.current()) return;
      await this.read();
      if (this.current()) this.reconnect = setTimeout(() => this.connect(), this.frame.view ? 300 : 1500);
    };
    const install = (event: Event) => {
      if (!current()) return;
      try { this.install(sourceFrameSchema.parse(JSON.parse((event as MessageEvent<string>).data)).snapshot); }
      catch { void recover(); }
    };
    source.addEventListener("snapshot", install); source.addEventListener("refreshed", install);
    source.addEventListener("source.status", event => {
      if (!current() || !this.frame.view) return;
      try {
        const status = sourceStatusSchema.parse(JSON.parse((event as MessageEvent<string>).data)), old = this.frame.view;
        if (status.workspaceId !== old.workspaceId || status.viewId !== old.cursor.viewId || status.generation !== old.generation) { void recover(); return; }
        this.install({ ...old, ...status });
      } catch { void recover(); }
    });
    source.onerror = () => { void recover(); };
  }
  dispose = () => {
    if (this.closed) return;
    this.parent.signal.removeEventListener("abort", this.dispose); this.source?.close(); clearTimeout(this.reconnect);
    this.witness.abort(); this.lifetime.abort(); this.closed = true; this.frame = { view: null, witness: null };
    for (const listener of this.listeners) listener(); this.listeners.clear();
  };
}
