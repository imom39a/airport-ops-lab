import { sourceRetentionPolicySchema, type SourceEvidence, type SourceOperationReceipt, type SourceOriginalAudit, type SourceOriginalResult, type SourceRetentionPolicy } from "@airline/contracts";
import { createSourceEvidenceClient, createSourceOriginalClient, RequestError, sourceProviderOperationId, StaleContextError, type ContextLease, type OperationalTransport } from "@airline/operational-client";
import type { SourcesController } from "./controller";

export type SourceEvidenceTask = "requests" | "audit" | null;
type RetentionDraft = Record<keyof SourceRetentionPolicy, string>;
export interface SourceEvidenceState {
  task: SourceEvidenceTask; busy: boolean; denied: boolean; problem: string; message: string;
  operations: readonly SourceOperationReceipt[]; nextCursor: string | null; details: Readonly<Record<string, SourceOriginalResult>>;
  audit: SourceOriginalAudit | null; evidence: SourceEvidence | null; retention: SourceRetentionPolicy | null;
  retentionDraft: RetentionDraft; draftRevision: number;
}
const emptyDraft = (): RetentionDraft => ({ auditEntries: "", diagnosticEntries: "", viewEntries: "", completedOperationDetails: "", operationTransitions: "", callbackEntries: "" });
const empty = (): SourceEvidenceState => ({ task: null, busy: false, denied: false, problem: "", message: "", operations: [], nextCursor: null, details: {}, audit: null, evidence: null, retention: null, retentionDraft: emptyDraft(), draftRevision: 0 });
const draft = (policy: SourceRetentionPolicy): RetentionDraft => ({ auditEntries: String(policy.auditEntries), diagnosticEntries: String(policy.diagnosticEntries), viewEntries: String(policy.viewEntries), completedOperationDetails: String(policy.completedOperationDetails), operationTransitions: String(policy.operationTransitions), callbackEntries: String(policy.callbackEntries) });

/** Private administration projections. The server owns original identity and current visibility. */
export class SourceEvidenceController {
  private state = empty();
  private readonly parent: ContextLease;
  private readonly evidenceApi;
  private readonly originalsApi;
  private readonly unlisten;
  private taskSignal = new AbortController();
  private ownerKey = "";
  private sequence = 0;
  private closed = false;
  private listeners = new Set<() => void>();
  constructor(private readonly options: {
    workspaceId: string; tenantId: string; actorId: string; transport: OperationalTransport; capture: () => ContextLease;
    sources: Pick<SourcesController, "snapshot" | "subscribe" | "capture">; refreshAccess: () => Promise<void>;
  }) {
    this.parent = options.capture();
    this.evidenceApi = createSourceEvidenceClient(options.transport, options.workspaceId);
    this.originalsApi = createSourceOriginalClient(options.transport, options.workspaceId);
    this.unlisten = options.sources.subscribe(this.sourceChanged);
    this.parent.signal.addEventListener("abort", this.dispose, { once: true });
    this.sourceChanged();
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<SourceEvidenceState>) { if (this.closed) return; this.state = { ...this.state, ...patch }; for (const listener of this.listeners) listener(); }
  canAdmin() { return !this.closed && !this.state.denied && this.parent.isCurrent() && !!this.options.sources.snapshot().view?.canAdmin; }
  private retire(task = this.state.task) {
    this.taskSignal.abort(); this.taskSignal = new AbortController(); this.sequence++;
    this.state = { ...empty(), task, draftRevision: this.state.draftRevision + 1 };
    this.publish({});
  }
  private sourceChanged = () => {
    if (this.closed) return;
    const source = this.options.sources.snapshot(), lease = this.options.sources.capture();
    const key = JSON.stringify([lease.context, source.view?.canAdmin ?? false, !!source.view]);
    if (key === this.ownerKey) return;
    this.ownerKey = key; this.retire();
    if (this.state.task === "requests" && this.canAdmin()) void this.refreshOriginals();
  };
  setTask(task: SourceEvidenceTask) {
    if (this.closed || task === this.state.task) return;
    this.retire(task);
    if (task === "requests" && this.canAdmin()) void this.refreshOriginals();
  }
  private capture(): ContextLease {
    const source = this.options.sources.capture(), signal = this.taskSignal;
    if (!this.canAdmin() || !this.state.task || !source.isCurrent()) throw new StaleContextError();
    return { context: source.context, signal: AbortSignal.any([source.signal, this.parent.signal, signal.signal]),
      isCurrent: () => !this.closed && !signal.signal.aborted && this.canAdmin() && source.isCurrent() && this.parent.isCurrent() };
  }
  private failed(lease: ContextLease, failure: unknown) {
    if (!lease.isCurrent()) return;
    if (failure instanceof RequestError && [401, 403, 404, 409].includes(failure.status)) {
      this.retire(); this.publish({ denied: true, problem: "Refresh current workspace access to inspect source originals." });
      void this.options.refreshAccess(); return;
    }
    this.publish({ problem: failure instanceof Error ? failure.message : "The current source evidence could not be confirmed." });
  }
  private current(lease: ContextLease, sequence: number) { return lease.isCurrent() && sequence === this.sequence; }
  async refreshOriginals(more = false) {
    if (this.state.task !== "requests" || !this.canAdmin() || this.state.busy || more && !this.state.nextCursor) return;
    const lease = this.capture(), sequence = ++this.sequence, cursor = more ? this.state.nextCursor : null;
    this.publish({ busy: true, problem: "" });
    try {
      const page = await this.evidenceApi.page(lease, cursor);
      if (!this.current(lease, sequence)) return;
      const operations = [...(more ? this.state.operations : []), ...page.operations];
      this.publish({ operations: [...new Map(operations.map(row => [row.operationId, row])).values()], nextCursor: page.nextCursor, details: more ? this.state.details : {} });
    } catch (failure) { if (this.current(lease, sequence)) this.failed(lease, failure); }
    finally { if (this.current(lease, sequence)) this.publish({ busy: false }); }
  }
  private async match(id: string, previous: SourceOperationReceipt, receipt: SourceOperationReceipt, original: SourceOriginalResult, lease: ContextLease) {
    if (original.realm !== lease.context.realm || original.tenantId !== this.options.tenantId || original.workspaceId !== this.options.workspaceId ||
      receipt.operationId !== id || original.receipt.operationId !== id || receipt.recordId !== previous.recordId ||
      receipt.connectionId !== previous.connectionId || receipt.generation !== previous.generation || receipt.configurationVersion !== previous.configurationVersion)
      throw new Error("The returned original does not match this current workspace request.");
    if (original.state === "retained") {
      const target = original.target, envelope = original.envelope, value = original.receipt;
      if (envelope.operationId !== id || envelope.recordId !== value.recordId || envelope.generation !== value.generation ||
        target.connectionId !== value.connectionId || target.configurationVersion !== value.configurationVersion ||
        target.providerOperationId !== await sourceProviderOperationId(this.options.tenantId, id) ||
        original.clientAttribution && (original.clientAttribution.operationId !== id || original.clientAttribution.actorId !== original.actorId ||
          original.clientAttribution.tenantId !== original.tenantId || original.clientAttribution.workspaceId !== original.workspaceId))
        throw new Error("The immutable original body, target or attribution does not match its receipt.");
    }
    if (!lease.isCurrent()) throw new StaleContextError();
    return original;
  }
  async recover(id: string) {
    const previous = this.state.operations.find(row => row.operationId === id);
    if (!previous || this.state.busy || this.state.task !== "requests" || !this.canAdmin()) return;
    const lease = this.capture(), sequence = ++this.sequence; this.publish({ busy: true, problem: "" });
    try {
      const receipt = await this.originalsApi.receipt(lease, id);
      const original = await this.match(id, previous, receipt, await this.originalsApi.original(lease, id), lease);
      if (!this.current(lease, sequence)) return;
      this.publish({ operations: this.state.operations.map(row => row.operationId === id ? original.receipt : row), details: { ...this.state.details, [id]: original } });
    } catch (failure) { if (this.current(lease, sequence)) this.failed(lease, failure); }
    finally { if (this.current(lease, sequence)) this.publish({ busy: false }); }
  }
  async resume(id: string) {
    const original = this.state.details[id], previous = this.state.operations.find(row => row.operationId === id);
    if (!previous || !original || original.state !== "retained" || original.actorId !== this.options.actorId || original.resumption !== "eligible" || this.state.busy || !this.canAdmin()) return;
    const lease = this.capture(), sequence = ++this.sequence; this.publish({ busy: true, problem: "" });
    try {
      const receipt = await this.originalsApi.resume(lease, id);
      const next = await this.match(id, previous, receipt, await this.originalsApi.original(lease, id), lease);
      if (!this.current(lease, sequence)) return;
      this.publish({ operations: this.state.operations.map(row => row.operationId === id ? next.receipt : row), details: { ...this.state.details, [id]: next } });
    } catch (failure) { if (this.current(lease, sequence)) this.failed(lease, failure); }
    finally { if (this.current(lease, sequence)) this.publish({ busy: false }); }
  }
  editRetention(key: keyof SourceRetentionPolicy, value: string) { this.publish({ retentionDraft: { ...this.state.retentionDraft, [key]: value }, draftRevision: this.state.draftRevision + 1, message: "" }); }
  async inspect() {
    if (this.state.task !== "audit" || !this.canAdmin() || this.state.busy) return;
    const lease = this.capture(), sequence = ++this.sequence, revision = this.state.draftRevision;
    this.publish({ busy: true, problem: "", message: "" });
    try {
      const [audit, evidence, retention] = await Promise.all([this.evidenceApi.audit(lease), this.evidenceApi.diagnostics(lease), this.evidenceApi.retention(lease)]);
      if (!this.current(lease, sequence)) return;
      this.validateEvidence(evidence);
      this.publish({ audit, evidence, retention: retention.retention, ...(revision === this.state.draftRevision ? { retentionDraft: draft(retention.retention) } : {}) });
    } catch (failure) { if (this.current(lease, sequence)) this.failed(lease, failure); }
    finally { if (this.current(lease, sequence)) this.publish({ busy: false }); }
  }
  async saveRetention() {
    if (this.state.task !== "audit" || !this.state.retention || !this.canAdmin() || this.state.busy) return;
    const parsed = sourceRetentionPolicySchema.safeParse(Object.fromEntries(Object.entries(this.state.retentionDraft).map(([key, value]) => [key, /^\d+$/.test(value) ? Number(value) : NaN])));
    if (!parsed.success) { this.publish({ problem: "Use whole retention counts from 1 to 10,000 for every record class." }); return; }
    const lease = this.capture(), sequence = ++this.sequence, revision = this.state.draftRevision, policy = Object.freeze(parsed.data);
    this.publish({ busy: true, problem: "", message: "" });
    try {
      const result = await this.evidenceApi.saveRetention(lease, policy);
      if (!this.current(lease, sequence)) return;
      this.publish({ retention: result.retention, message: "Source retention classes saved.", ...(revision === this.state.draftRevision ? { retentionDraft: draft(result.retention) } : {}) });
    } catch (failure) { if (this.current(lease, sequence)) this.failed(lease, failure); }
    finally { if (this.current(lease, sequence)) this.publish({ busy: false }); }
  }
  private validateEvidence(evidence: SourceEvidence) {
    if (evidence.workspaceId !== this.options.workspaceId || evidence.snapshot.workspaceId !== this.options.workspaceId ||
      evidence.connections.some(connection => connection.workspaceId !== this.options.workspaceId || connection.tenantId !== this.options.tenantId))
      throw new Error("The returned evidence belongs to another workspace.");
  }
  async download() {
    if (this.state.task !== "audit" || !this.canAdmin() || this.state.busy) return null;
    const lease = this.capture(), sequence = ++this.sequence; this.publish({ busy: true, problem: "" });
    try {
      const evidence = await this.evidenceApi.export(lease);
      if (!this.current(lease, sequence)) return null;
      this.validateEvidence(evidence);
      return { filename: `source-evidence-${this.options.workspaceId}.json`, content: JSON.stringify(evidence, null, 2) + "\n" };
    } catch (failure) { if (this.current(lease, sequence)) this.failed(lease, failure); return null; }
    finally { if (this.current(lease, sequence)) this.publish({ busy: false }); }
  }
  dispose = () => {
    if (this.closed) return;
    this.unlisten(); this.parent.signal.removeEventListener("abort", this.dispose); this.taskSignal.abort();
    this.state = empty(); this.closed = true;
    for (const listener of this.listeners) listener(); this.listeners.clear();
  };
}
