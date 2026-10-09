import type { LocalOriginalContext, RetainedLocalEditSummary } from "@airline/contracts";
import { createCustomerSchemaClient, OperationalContext, StaleContextError, type ContextLease, type OperationalTransport } from "@airline/operational-client";

/** A current read lifetime. Original intent and receipts remain in their one owner. */
export class LocalOriginalObservation {
  private readonly scope: OperationalContext;
  private readonly api;
  private readonly readScope;
  private witnessKey: string | null = null;
  private readGate: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  constructor(private readonly options: { record: RetainedLocalEditSummary; transport: OperationalTransport; parent: ContextLease; retired: () => void }) {
    const { record, parent } = options;
    this.scope = new OperationalContext({ ...parent.context, tenantId: record.tenantId, workspaceId: record.workspaceId,
      installationId: record.request.scope.installationId, runId: record.request.scope.runId ?? null,
      sourceGeneration: record.sourceGeneration, visibilityVersion: null, moduleId: "originals:customer-fields" });
    this.api = createCustomerSchemaClient(options.transport, record.workspaceId);
    this.readScope = { namespace: record.request.entity.namespace, ...(record.request.scope.runId ? { runId: record.request.scope.runId } : {}) };
    parent.signal.addEventListener("abort", this.retire, { once: true });
  }
  private capture(): ContextLease {
    const lease = this.scope.capture(), parent = this.options.parent;
    return { context: lease.context, signal: AbortSignal.any([parent.signal, lease.signal]),
      isCurrent: () => !this.closed && parent.isCurrent() && lease.isCurrent() };
  }
  private assertCurrent() {
    const { record, parent } = this.options;
    if (this.closed || !parent.isCurrent() || parent.signal.aborted || parent.context.realm !== record.realm || parent.context.actorId !== record.actorId) throw new StaleContextError();
  }
  private readWitness(): Promise<LocalOriginalContext> {
    const result = this.readGate.then(async () => {
      this.assertCurrent();
      const { record } = this.options, witness = await this.api.originalContext(this.capture(), this.readScope, record.request.operationId);
      this.assertCurrent();
      const current = witness.context, original = record.request.scope;
      if (current.installation.id !== original.installationId || current.installation.environment !== original.environment
        || current.installation.namespace !== record.request.entity.namespace || current.synthetic?.runId !== original.runId
        || current.synthetic?.resetGeneration !== original.resetGeneration
        || record.realm === "named" && (current.permissionRevision === undefined || current.sourceGeneration === undefined)) throw new StaleContextError();
      return witness;
    });
    this.readGate = result.then(() => undefined, () => undefined);
    return result;
  }
  private async revalidate() {
    try {
      const witness = await this.readWitness(), key = JSON.stringify(witness);
      if (this.witnessKey !== null && this.witnessKey !== key) throw new StaleContextError();
      return { witness, key };
    } catch (failure) { this.retire(); throw failure; }
  }
  async recover() {
    const { record, parent } = this.options, { witness, key } = await this.revalidate();
    if (this.witnessKey === null) {
      this.witnessKey = key;
      this.scope.replace({ ...parent.context, tenantId: record.tenantId, workspaceId: record.workspaceId,
        installationId: witness.context.installation.id, runId: record.request.scope.runId ?? null,
        sourceGeneration: witness.context.sourceGeneration ?? witness.context.synthetic?.resetGeneration ?? null,
        visibilityVersion: key, moduleId: "originals:customer-fields" });
      this.schedule();
    }
    const context = this.capture(), result = await this.api.original(context, this.readScope, record.request.operationId);
    if (result.actorId !== record.actorId || JSON.stringify(result.request) !== JSON.stringify(record.request)) throw Error("This local result does not match the immutable original actor, scope or body.");
    await this.revalidate();
    if (!context.isCurrent()) throw new StaleContextError();
    return { receipt: result.receipt, context };
  }
  async resend() {
    this.assertCurrent();
    const { record } = this.options;
    // Explicit replay preserves submitted intent. The service checks current
    // admission and returns an existing receipt without another contribution.
    await this.api.edit(this.capture(), this.readScope, record.request, record.naming);
    // The write reply does not confer a current read lifetime for protected data.
    return this.recover();
  }
  private schedule() {
    if (this.closed || this.timer || this.witnessKey === null) return;
    this.timer = setTimeout(async () => {
      this.timer = undefined;
      try { await this.revalidate(); this.schedule(); }
      catch { /* Retirement clears the observation and cancels its held lookup. */ }
    }, 1000);
  }
  private retire = () => {
    if (this.closed) return;
    this.options.retired();
    this.close();
  };
  close() {
    if (this.closed) return;
    this.closed = true; clearTimeout(this.timer); this.timer = undefined; this.witnessKey = null;
    this.options.parent.signal.removeEventListener("abort", this.retire);
    this.scope.close();
  }
}
