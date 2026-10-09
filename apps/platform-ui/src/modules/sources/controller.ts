import { sourceFrameSchema, sourceStatusSchema, type SourceCatalog, type SourceComparison, type SourceConnection, type SourcePreview, type SourceSnapshot } from "@airline/contracts";
import { createSourceClient, OperationalContext, RequestError, type ContextLease, type OperationalTransport, type PreparedSourceInput } from "@airline/operational-client";
import { scopeInput } from "./presentation";

export type SourceAction = "create" | "test" | "preview" | "sync" | "update" | "rotate" | "ingestion" | "dispatch" | "review" | "activate";
export type SourceFeedback = { text: string; tone: "success" | "warning" | "danger" };
type PreparedSourceDraft = Omit<PreparedSourceInput, "airlines" | "stations"> & { airlines: string; stations: string };
export interface SourceDraft {
  prepared: PreparedSourceDraft; preparedRevision: number;
  credential: string; credentialRevision: number;
  selected: string[]; replace: boolean;
  comparison: SourceComparison | null; reviewEpoch: number;
  preview: SourcePreview | null;
  pending: Partial<Record<SourceAction, boolean>>;
  feedback: Partial<Record<SourceAction, SourceFeedback>>;
}
export interface SourcesState {
  catalog: SourceCatalog | null; view: SourceSnapshot | null;
  profileId: string; loading: boolean; delivery: "Connecting" | "Current" | "Reconnecting";
  problem: string; createPending: boolean; createFeedback: SourceFeedback | null;
  drafts: Record<string, SourceDraft>;
}
const prepared = (connection: SourceConnection): PreparedSourceDraft => ({ profileId: connection.profileId, airlines: connection.airlines.join(", "), stations: connection.stations.join(", "), capabilities: [...connection.capabilities] });
const draft = (connection: SourceConnection): SourceDraft => ({ prepared: prepared(connection), preparedRevision: 0, credential: "", credentialRevision: 0, selected: [...connection.capabilities], replace: false, comparison: null, reviewEpoch: 0, preview: null, pending: {}, feedback: {} });
const evidence = (catalog: SourceCatalog, view: SourceSnapshot) => JSON.stringify([view.generation, view.cursor.viewId, view.cursor.sequence, view.bindings.map(binding => [binding.capability, binding.airline, binding.station, binding.connectionId, binding.installation, binding.configurationVersion, binding.configurationFingerprint, binding.mappingVersion, binding.policyVersion, binding.ready, binding.health.state, binding.health.code, binding.freshness.stale]), catalog.connections.map(connection => [connection.id, connection.configurationVersion, connection.generation, connection.ready, connection.observationReady, connection.observationCoverage, connection.health.state, connection.health.code, connection.ingestionPaused, connection.dispatchPaused, connection.checkpoint, connection.localObservationRevision, connection.preparedObservationRevision])]);
const connectionIdentity = (connection: SourceConnection) => JSON.stringify([connection.tenantId, connection.workspaceId, connection.id, connection.namespace, connection.installation, connection.adapterId]);
const connectionEvidence = (connection: SourceConnection) => JSON.stringify([connectionIdentity(connection), connection.configurationVersion, connection.configurationFingerprint, connection.mappingVersion, connection.policyVersion]);

/** Sources own one run-independent lease, stream and independent form intents. */
export class SourcesController {
  private state: SourcesState = { catalog: null, view: null, profileId: "", loading: true, delivery: "Connecting", problem: "", createPending: false, createFeedback: null, drafts: {} };
  private listeners = new Set<() => void>();
  private readonly closeSignal = new AbortController();
  private readonly scope: OperationalContext;
  private readonly api: ReturnType<typeof createSourceClient>;
  private readonly parent: ContextLease;
  private draftIdentities = new Map<string, string>();
  private connectionKeys = new Map<string, string>();
  private actionOwners = new Map<string, Map<SourceAction, number>>();
  private actionSequence = 0;
  private source: EventSource | undefined;
  private reconnect: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private started = false;
  private readSequence = 0;
  private evidenceKey = "";
  private ownerKey = "";
  private refreshing: Promise<void> | undefined;
  constructor(private readonly options: { workspaceId: string; transport: OperationalTransport; capture: () => ContextLease; refreshAccess: () => Promise<void> }) {
    this.parent = options.capture();
    this.scope = new OperationalContext({ ...this.parent.context, runId: null, moduleId: "sources" });
    this.api = createSourceClient(options.transport, options.workspaceId);
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<SourcesState>) { if (this.closed) return; this.state = { ...this.state, ...patch }; for (const listener of this.listeners) listener(); }
  private card(id: string, patch: Partial<SourceDraft>) { const current = this.state.drafts[id]; if (current) this.publish({ drafts: { ...this.state.drafts, [id]: { ...current, ...patch } } }); }
  /** The existing current source resource lease also fences private child tasks. */
  capture(): ContextLease {
    const parent = this.options.capture(), local = this.scope.capture();
    return { context: local.context, signal: AbortSignal.any([parent.signal, local.signal, this.closeSignal.signal]), isCurrent: () => !this.closed && parent.isCurrent() && local.isCurrent() };
  }
  private beginAction(id: string, action: SourceAction) {
    const token = ++this.actionSequence, owners = this.actionOwners.get(id) ?? new Map<SourceAction, number>();
    owners.set(action, token); this.actionOwners.set(id, owners);
    return token;
  }
  private ownsAction(id: string, action: SourceAction, token: number) { return !this.closed && this.actionOwners.get(id)?.get(action) === token; }
  private cancelAction(id: string, action: SourceAction) { this.actionOwners.get(id)?.delete(action); }
  private invalidateReviews() {
    for (const id of Object.keys(this.state.drafts)) this.cancelAction(id, "review");
    this.publish({ drafts: Object.fromEntries(Object.entries(this.state.drafts).map(([id, value]) => [id, { ...value, comparison: null, preview: null, reviewEpoch: value.reviewEpoch + 1, pending: { ...value.pending, review: false } }])) });
  }
  private install(catalog: SourceCatalog, view: SourceSnapshot) {
    if (view.workspaceId !== this.options.workspaceId) throw Error("The source view belongs to another workspace.");
    const old = this.state.view;
    if (old && (view.generation < old.generation || view.cursor.viewId === old.cursor.viewId && view.generation === old.generation && view.cursor.sequence < old.cursor.sequence)) return;
    if (old && old.cursor.viewId !== view.cursor.viewId) { this.withdraw(); void this.options.refreshAccess(); return; }
    if (!view.bindings.every(binding => catalog.connections.some(connection => connection.id === binding.connectionId && connection.namespace === binding.namespace && connection.installation.id === binding.installation.id && connection.configurationVersion === binding.configurationVersion && connection.configurationFingerprint === binding.configurationFingerprint))) throw Error("Source ownership changed during refresh. Refresh current observations.");
    const nextEvidence = evidence(catalog, view);
    const nextOwners = JSON.stringify([view.generation, view.cursor.viewId, view.bindings.map(binding => [binding.capability, binding.airline, binding.station, binding.connectionId, binding.installation, binding.namespace, binding.configurationVersion, binding.configurationFingerprint, binding.mappingVersion, binding.policyVersion])]);
    const ownersChanged = nextOwners !== this.ownerKey;
    if (nextEvidence !== this.evidenceKey) this.invalidateReviews();
    const drafts = Object.fromEntries(catalog.connections.map(connection => {
      const previous = this.state.drafts[connection.id], identity = connectionIdentity(connection), resourceKey = connectionEvidence(connection);
      const connectionChanged = resourceKey !== this.connectionKeys.get(connection.id);
      const current = previous && this.draftIdentities.get(connection.id) === identity ? previous : draft(connection);
      if (current !== previous) this.actionOwners.delete(connection.id);
      if (connectionChanged) { this.cancelAction(connection.id, "preview"); this.cancelAction(connection.id, "review"); }
      this.draftIdentities.set(connection.id, identity);
      this.connectionKeys.set(connection.id, resourceKey);
      return [connection.id, ownersChanged ? { ...current, pending: {} } : connectionChanged ? { ...current, pending: { ...current.pending, preview: false, review: false } } : current];
    }));
    const currentIds = new Set(catalog.connections.map(connection => connection.id));
    for (const id of this.draftIdentities.keys()) if (!currentIds.has(id)) { this.draftIdentities.delete(id); this.connectionKeys.delete(id); this.actionOwners.delete(id); }
    if (ownersChanged) {
      const parent = this.options.capture();
      this.actionOwners.clear();
      this.scope.replace({ ...parent.context, moduleId: "sources", runId: null, sourceGeneration: view.generation, installationId: nextOwners });
    }
    this.ownerKey = nextOwners; this.evidenceKey = nextEvidence;
    this.publish({ catalog, view, drafts, loading: false, problem: "" });
    if (this.started && !this.source) queueMicrotask(() => { if (!this.closed && this.state.view && !this.source) this.openStream(); });
  }
  private withdraw() { this.invalidateReviews(); this.publish({ catalog: null, view: null, loading: false }); }
  private async failedRead(failure: unknown) {
    this.withdraw();
    this.publish({ problem: failure instanceof Error ? failure.message : "Source observations could not be refreshed." });
    if (failure instanceof RequestError && [401, 403, 404, 409].includes(failure.status)) await this.options.refreshAccess();
  }
  refresh = () => this.refreshing ?? this.refreshCurrent();
  private refreshCurrent() {
    const current = this.read().finally(() => { if (this.refreshing === current) this.refreshing = undefined; });
    this.refreshing = current;
    return current;
  }
  private async read() {
    const lease = this.capture(), sequence = ++this.readSequence;
    this.publish({ loading: true });
    try {
      const [catalog, view] = await Promise.all([this.api.catalog(lease), this.api.snapshot(lease)]);
      if (!lease.isCurrent() || sequence !== this.readSequence) return;
      this.install(catalog, view);
    } catch (failure) { if (lease.isCurrent() && sequence === this.readSequence) await this.failedRead(failure); }
    finally { if (!this.closed && sequence === this.readSequence) this.publish({ loading: false }); }
  }
  async start() {
    if (this.closed || this.started) return;
    this.started = true; this.parent.signal.addEventListener("abort", this.dispose, { once: true });
    if (!this.parent.isCurrent()) { this.dispose(); return; }
    await this.refresh(); if (!this.closed && this.state.view && !this.source) this.openStream();
  }
  private openStream() {
    if (this.closed || this.source) return;
    const lease = this.capture(), source = new EventSource(this.api.events(), { withCredentials: true }); this.source = source;
    const current = () => this.source === source && lease.isCurrent();
    const install = (event: Event) => {
      if (!current()) return;
      try {
        const next = sourceFrameSchema.parse(JSON.parse((event as MessageEvent<string>).data)).snapshot;
        if (this.state.catalog) this.install(this.state.catalog, next);
        this.publish({ delivery: "Current" }); void this.refresh();
      } catch { void recover(); }
    };
    const recover = async () => {
      if (this.source !== source || this.closed) return;
      source.close(); this.source = undefined; this.withdraw(); this.publish({ delivery: "Reconnecting" });
      try { await this.options.refreshAccess(); } catch { /* Read feedback owns the current connection warning. */ }
      if (this.closed) return;
      await this.refresh();
      if (!this.closed && !this.source) this.reconnect = setTimeout(() => this.openStream(), this.state.view ? 300 : 1500);
    };
    source.addEventListener("snapshot", install); source.addEventListener("refreshed", install);
    source.addEventListener("source.status", event => {
      if (!current() || !this.state.view || !this.state.catalog) return;
      try {
        const next = sourceStatusSchema.parse(JSON.parse((event as MessageEvent<string>).data)), old = this.state.view;
        if (next.workspaceId !== old.workspaceId || next.viewId !== old.cursor.viewId || next.generation !== old.generation) { void recover(); return; }
        this.install(this.state.catalog, { ...old, ...next }); this.publish({ delivery: "Current" }); void this.refresh();
      } catch { void recover(); }
    });
    source.onerror = () => { void recover(); };
    lease.signal.addEventListener("abort", () => { source.close(); if (this.source === source) this.source = undefined; }, { once: true });
  }
  chooseProfile(profileId: string) { this.publish({ profileId }); }
  editCredential(id: string, credential: string) { const value = this.state.drafts[id]; if (value) this.card(id, { credential, credentialRevision: value.credentialRevision + 1 }); }
  editPrepared(id: string, patch: Partial<PreparedSourceDraft>) { const value = this.state.drafts[id]; if (value) { this.cancelAction(id, "review"); this.card(id, { prepared: { ...value.prepared, ...patch }, preparedRevision: value.preparedRevision + 1, comparison: null, reviewEpoch: value.reviewEpoch + 1, pending: { ...value.pending, review: false } }); } }
  selectCapabilities(id: string, selected: string[]) { this.card(id, { selected }); }
  transfer(id: string, replace: boolean) { this.card(id, { replace }); }
  private feedback(id: string, action: SourceAction, feedback: SourceFeedback) { const value = this.state.drafts[id]; if (value) this.card(id, { feedback: { ...value.feedback, [action]: feedback } }); }
  private async action<T>(id: string, action: SourceAction, work: (lease: ContextLease) => Promise<T>, confirmed: (value: T) => void, text: string) {
    const value = this.state.drafts[id]; if (!value || value.pending[action] || !this.state.view?.canAdmin) return;
    const parent = this.options.capture(), lease = this.capture(), token = this.beginAction(id, action);
    this.card(id, { pending: { ...value.pending, [action]: true }, feedback: { ...value.feedback, [action]: undefined } });
    let decoded = false;
    try {
      const result = await work(lease); decoded = true;
      if (!lease.isCurrent() || !this.ownsAction(id, action, token)) return;
      confirmed(result); this.feedback(id, action, { tone: "success", text });
      await this.refreshCurrent();
      if (parent.isCurrent() && this.ownsAction(id, action, token) && this.state.problem) this.publish({ problem: `The action is confirmed. Current observations could not be refreshed. ${this.state.problem}` });
    } catch (failure) {
      if (parent.isCurrent() && lease.isCurrent() && this.ownsAction(id, action, token)) {
        this.feedback(id, action, { tone: "warning", text: `${failure instanceof Error ? failure.message : "The result could not be read."} ${decoded ? "The action is confirmed." : "Action outcome not confirmed. Refresh current state before another deliberate change."}` });
        if (failure instanceof RequestError && [401, 403, 404].includes(failure.status)) { this.withdraw(); await this.options.refreshAccess(); }
      }
    } finally { const current = this.state.drafts[id]; if (current && this.ownsAction(id, action, token)) { this.cancelAction(id, action); this.card(id, { pending: { ...current.pending, [action]: false } }); } }
  }
  private installConnection(connection: SourceConnection) { if (this.state.catalog) this.publish({ catalog: { ...this.state.catalog, connections: this.state.catalog.connections.map(current => current.id === connection.id ? connection : current) } }); }
  async create() {
    if (this.state.createPending || !this.state.profileId || !this.state.view?.canAdmin) return;
    const lease = this.capture(), profileId = this.state.profileId;
    this.publish({ createPending: true, createFeedback: null });
    try { const connection = await this.api.create(lease, profileId); if (!lease.isCurrent()) return; this.publish({ createFeedback: { tone: "success", text: `Prepared ${connection.label}. No source ownership changed.` } }); await this.refreshCurrent(); }
    catch (failure) { if (lease.isCurrent()) this.publish({ createFeedback: { tone: "warning", text: `${failure instanceof Error ? failure.message : "The result could not be read."} Preparation outcome not confirmed. Refresh current connections before creating another.` } }); }
    finally { if (!this.closed) this.publish({ createPending: false }); }
  }
  test(id: string) { return this.action(id, "test", lease => this.api.test(lease, id), result => this.installConnection(result.connection), "Connectivity test confirmed. Observation coverage is unchanged."); }
  preview(id: string) { return this.action(id, "preview", lease => this.api.preview(lease, id), result => this.card(id, { preview: result }), "Preview returned. No observations were ingested."); }
  sync(id: string) { this.invalidateReviews(); return this.action(id, "sync", lease => this.api.sync(lease, id), result => { this.installConnection(result.connection); if (this.state.catalog) this.install(this.state.catalog, result.snapshot); }, "Synchronization confirmed."); }
  rotate(id: string) { const value = this.state.drafts[id]; if (!value) return; const revision = value.credentialRevision, credential = value.credential; this.invalidateReviews(); return this.action(id, "rotate", lease => this.api.rotate(lease, id, credential), result => { this.installConnection(result); if (this.state.drafts[id]?.credentialRevision === revision) this.card(id, { credential: "" }); }, "Credential reference rotation confirmed."); }
  update(id: string) { const value = this.state.drafts[id]; if (!value) return; const revision = value.preparedRevision, input: PreparedSourceInput = { ...value.prepared, airlines: scopeInput(value.prepared.airlines), stations: scopeInput(value.prepared.stations), capabilities: [...value.prepared.capabilities] }; this.invalidateReviews(); return this.action(id, "update", lease => this.api.update(lease, id, input), result => { this.installConnection(result); if (this.state.drafts[id]?.preparedRevision === revision) this.card(id, { prepared: prepared(result) }); }, "Prepared configuration save confirmed."); }
  pause(id: string, axis: "ingestion" | "dispatch", paused: boolean) { this.invalidateReviews(); return this.action(id, axis, lease => this.api.pause(lease, id, axis === "ingestion" ? { ingestionPaused: paused } : { dispatchPaused: paused }), result => this.installConnection(result), `${axis === "ingestion" ? "Ingestion" : "Dispatch"} ${paused ? "pause" : "resume"} confirmed.`); }
  async review(id: string) {
    const value = this.state.drafts[id]; if (!value || value.pending.review || !this.state.view?.canAdmin) return;
    const lease = this.capture(), epoch = value.reviewEpoch + 1, token = this.beginAction(id, "review");
    this.card(id, { comparison: null, reviewEpoch: epoch, pending: { ...value.pending, review: true } });
    try { const comparison = await this.api.comparison(lease, id); if (lease.isCurrent() && this.ownsAction(id, "review", token) && this.state.drafts[id]?.reviewEpoch === epoch) this.card(id, { comparison }); }
    catch (failure) { if (lease.isCurrent() && this.ownsAction(id, "review", token) && this.state.drafts[id]?.reviewEpoch === epoch) this.feedback(id, "review", { tone: "danger", text: failure instanceof Error ? failure.message : "Comparison could not be read." }); }
    finally { const current = this.state.drafts[id]; if (current && this.ownsAction(id, "review", token)) { this.cancelAction(id, "review"); this.card(id, { pending: { ...current.pending, review: false } }); } }
  }
  activate(id: string, reviewed: boolean) {
    const value = this.state.drafts[id]; if (!value || reviewed && !value.comparison) return;
    const input = reviewed ? { capabilities: [...value.selected], ...(value.replace ? { replace: true } : {}), reviewFingerprint: value.comparison!.reviewFingerprint } : {};
    this.invalidateReviews();
    return this.action(id, "activate", lease => this.api.activate(lease, id, input), result => { this.installConnection(result.connection); if (this.state.catalog) this.install(this.state.catalog, result.snapshot); }, "Activation confirmed. A fresh source generation is current.");
  }
  dispose = () => { if (this.closed) return; this.parent.signal.removeEventListener("abort", this.dispose); this.source?.close(); clearTimeout(this.reconnect); this.scope.close(); this.closeSignal.abort(); this.actionOwners.clear(); this.draftIdentities.clear(); this.connectionKeys.clear(); this.state = { ...this.state, catalog: null, view: null, drafts: {} }; this.closed = true; for (const listener of this.listeners) listener(); this.listeners.clear(); };
}
