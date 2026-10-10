import { connectedCommandSchema, sourceOriginalTargetSchema, type ConnectedRecord, type SourceSnapshot } from "@airline/contracts";
import { createSourceOriginalClient, OperationalContext, RequestError, sourceProviderOperationId, StaleContextError, type ContextLease, type NamingCapture, type OperationalTransport } from "@airline/operational-client";
import type { OriginalSourceOperation, SourceOriginalOperationsController } from "../../runtime";
import type { SourcesController } from "./controller";

export interface SourceRequestState {
  recordId: string; gate: string; draftRevision: number; active: boolean; busy: boolean;
  original: OriginalSourceOperation | null; problem: string;
}
const viewKey = (view: SourceSnapshot | null) => view ? JSON.stringify([view.generation, view.cursor.viewId, view.bindings.map(binding => [binding.capability, binding.airline, binding.station, binding.connectionId, binding.namespace, binding.installation, binding.configurationFingerprint, binding.mappingVersion, binding.policyVersion, binding.available, binding.dispatchPaused])]) : "";

/** Independent request intent. Source administration never owns or repeats this command. */
export class SourceRequestsController {
  private state: SourceRequestState = { recordId: "", gate: "", draftRevision: 0, active: false, busy: false, original: null, problem: "" };
  private readonly scope: OperationalContext;
  private readonly api;
  private taskSignal = new AbortController();
  private readonly parent: ContextLease;
  private readonly unlistenSource;
  private readonly unlistenOriginals;
  private listeners = new Set<() => void>();
  private closed = false;
  private evidence = "";
  constructor(private readonly options: {
    workspaceId: string; tenantId: string; actorId: string; transport: OperationalTransport; capture: () => ContextLease;
    captureNaming: () => Promise<NamingCapture | null>; originals: SourceOriginalOperationsController;
    sources: Pick<SourcesController, "snapshot" | "subscribe" | "refresh">; refreshAccess: () => Promise<void>;
  }) {
    this.parent = options.capture();
    this.scope = new OperationalContext({ ...this.parent.context, runId: null, moduleId: "sources" });
    this.api = createSourceOriginalClient(options.transport, options.workspaceId);
    this.unlistenSource = options.sources.subscribe(this.sourceChanged);
    this.unlistenOriginals = options.originals.subscribe(this.originalChanged);
    this.sourceChanged(); this.originalChanged();
    this.parent.signal.addEventListener("abort", this.dispose, { once: true });
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<SourceRequestState>) { if (this.closed) return; this.state = { ...this.state, ...patch }; for (const listener of this.listeners) listener(); }
  private originalChanged = () => this.publish({ original: [...this.options.originals.sourceSnapshot()].reverse().find(record => record.workspaceId === this.options.workspaceId) ?? null });
  private sourceChanged = () => {
    const view = this.options.sources.snapshot().view, key = viewKey(view);
    if (key === this.evidence || this.closed) return;
    this.evidence = key;
    this.scope.replace({ ...this.options.capture().context, runId: null, moduleId: "sources", sourceGeneration: view?.generation ?? null, installationId: view?.cursor.viewId ?? null });
    this.options.originals.forgetSourceReceipts(this.options.workspaceId);
    this.publish({ busy: false });
  };
  setActive(active: boolean) {
    if (this.closed || active === this.state.active) return;
    if (!active) {
      this.taskSignal.abort(); this.taskSignal = new AbortController();
      this.options.originals.forgetSourceReceipts(this.options.workspaceId);
      this.publish({ active: false, busy: false, problem: "" });
    } else this.publish({ active: true });
  }
  chooseRecord(recordId: string) {
    if (!this.flights().some(record => record.id === recordId)) return;
    this.publish({ recordId, draftRevision: this.state.draftRevision + 1, problem: "" });
  }
  editGate(gate: string) { this.publish({ gate, draftRevision: this.state.draftRevision + 1, problem: "" }); }
  clearDraft() { this.publish({ recordId: "", gate: "", draftRevision: this.state.draftRevision + 1, problem: "" }); }
  flights(): ConnectedRecord[] { return this.options.sources.snapshot().view?.records.filter(record => record.kind === "flightLeg" && !!record.operatingSubject) ?? []; }
  unavailable() {
    const source = this.options.sources.snapshot(), selected = this.flights().find(record => record.id === this.state.recordId);
    if (this.options.originals.problem()) return this.options.originals.problem()!;
    if (this.state.original) return "Resolve and acknowledge the retained original before another request.";
    if (!source.view?.canOperate) return "A current operational workspace grant is required.";
    if (!selected) return this.state.recordId ? "This exact operating flight is unavailable. Choose a current flight explicitly." : "Choose a dated connected operating flight.";
    const owner = source.view.bindings.find(binding => binding.capability === "flight.setGate" && binding.airline === selected.airline && binding.station === selected.station);
    if (!owner?.available || !owner.ready || owner.dispatchPaused || owner.health.state !== "healthy" || owner.freshness.stale) return "The current action owner cannot dispatch this request. Refresh source evidence.";
    if (!/^[A-Z0-9 -]{1,12}$/.test(this.state.gate)) return "Use 1 to 12 uppercase letters, digits, spaces or hyphens for the source gate.";
    return "";
  }
  private capture() {
    const parent = this.options.capture(), local = this.scope.capture(), task = this.taskSignal;
    if (this.closed || !this.state.active || !parent.isCurrent() || !local.isCurrent()) throw new StaleContextError();
    return { context: local.context, signal: AbortSignal.any([parent.signal, local.signal, task.signal]), isCurrent: () => !this.closed && this.state.active && !task.signal.aborted && parent.isCurrent() && local.isCurrent() };
  }
  async submit() {
    if (this.state.busy || this.unavailable()) return;
    const lease = this.capture(), draftRevision = this.state.draftRevision;
    const { catalog, view } = this.options.sources.snapshot(), record = this.flights().find(record => record.id === this.state.recordId)!;
    const binding = view!.bindings.find(value => value.capability === "flight.setGate" && value.airline === record.airline && value.station === record.station)!;
    const connection = catalog!.connections.find(value => value.id === binding.connectionId)!;
    const envelope = connectedCommandSchema.parse({ operationId: crypto.randomUUID(), command: "setGate", recordId: record.id, generation: view!.generation, expectedRevision: record.provenance.sourceRevision, payload: { gate: this.state.gate } });
    const frozenTarget = structuredClone({ connectionId: binding.connectionId, profileId: connection.profileId, namespace: binding.namespace, installation: binding.installation,
      configurationVersion: binding.configurationVersion, configurationFingerprint: binding.configurationFingerprint, mappingVersion: binding.mappingVersion, policyVersion: binding.policyVersion,
      externalId: record.externalId, operatingSubjectId: record.operatingSubject!.id, airline: record.airline, station: record.station });
    this.publish({ busy: true, problem: "" }); let original: OriginalSourceOperation | undefined;
    try {
      const providerOperationId = await sourceProviderOperationId(this.options.tenantId, envelope.operationId);
      if (!lease.isCurrent()) throw new StaleContextError();
      const naming = await this.options.captureNaming();
      if (!lease.isCurrent()) throw new StaleContextError();
      original = this.options.originals.retainSource({ kind: "source-command", realm: lease.context.realm, actorId: this.options.actorId, tenantId: this.options.tenantId, workspaceId: this.options.workspaceId,
        envelope, target: sourceOriginalTargetSchema.parse({ ...frozenTarget, providerOperationId }), naming });
      const receipt = await this.api.submit(lease, envelope, naming);
      if (!lease.isCurrent()) throw new StaleContextError();
      this.options.originals.settleSource(original, receipt, lease);
      if (this.state.draftRevision === draftRevision) this.publish({ gate: "", draftRevision: draftRevision + 1 });
    } catch (failure) {
      if (original) this.options.originals.noteSourceUncertain(original);
      if (lease.isCurrent()) {
        this.publish({ problem: original ? "The original result is not confirmed. Resolve this exact request before another action." : failure instanceof Error ? failure.message : "The original could not be prepared." });
        if (failure instanceof RequestError && [401, 403, 404].includes(failure.status)) void this.options.refreshAccess();
      }
    } finally { if (lease.isCurrent()) this.publish({ busy: false }); }
  }
  async resolve() {
    const original = this.state.original; if (!original || this.state.busy) return;
    const lease = this.capture(); this.publish({ busy: true, problem: "" });
    try { await this.options.originals.resolveSource(original, lease); }
    catch (failure) {
      if (lease.isCurrent()) {
        this.publish({ problem: failure instanceof Error ? failure.message : "The exact original remains uncertain." });
        throw failure;
      }
    }
    finally { if (lease.isCurrent()) this.publish({ busy: false }); }
  }
  async resume() {
    const original = this.state.original; if (!original || this.state.busy) return;
    const lease = this.capture(); this.publish({ busy: true, problem: "" });
    try { await this.options.originals.resumeSource(original, lease); }
    catch (failure) { if (lease.isCurrent()) this.publish({ problem: failure instanceof Error ? failure.message : "The exact original could not be resumed safely." }); }
    finally { if (lease.isCurrent()) this.publish({ busy: false }); }
  }
  acknowledge() { if (this.state.original) this.options.originals.acknowledgeSource(this.state.original); }
  dispose = () => {
    if (this.closed) return;
    this.unlistenSource(); this.unlistenOriginals(); this.parent.signal.removeEventListener("abort", this.dispose);
    this.scope.close(); this.taskSignal.abort(); this.options.originals.forgetSourceReceipts(this.options.workspaceId);
    this.state = { ...this.state, original: null, gate: "", recordId: "", active: false, busy: false, problem: "" }; this.closed = true;
    for (const listener of this.listeners) listener(); this.listeners.clear();
  };
}
