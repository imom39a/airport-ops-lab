import { commandEnvelopeSchema, receiptSchema, originalRunResultSchema, retainedRunIndexSchema, legacyRetainedRunIndexSchema, retainedRunSummarySchema, type Receipt, type RetainedRunSummary } from "@airline/contracts";
import { StaleContextError, type ContextLease, type OperationalTransport } from "@airline/operational-client";
import type { OriginalRunOperation } from "./contracts";

function freeze<T>(value: T): T {
  if (value && typeof value === "object") { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}
function summary(record: OriginalRunOperation): RetainedRunSummary {
  const { kind, realm, actorId, tenantId, workspaceId, runId, sourceGeneration, envelope, naming, state, outcome } = record;
  return retainedRunSummarySchema.parse({ kind, realm, actorId, tenantId, workspaceId, runId, sourceGeneration, envelope, naming, state, ...(outcome ? { outcome } : {}) });
}
function safeMessage(record: Pick<RetainedRunSummary, "state" | "outcome">) {
  if (record.state === "terminal") return record.outcome?.status === "rejected" ? "The original was rejected." : "The original completed.";
  return record.state === "pending" ? "The original is pending. Resolve this exact original before another action." : "Result not confirmed. Resolve this exact original before another action.";
}

export type OriginalStorage = Pick<Storage, "getItem" | "setItem">;
export type RetainedRunInput = Omit<OriginalRunOperation, "state" | "message" | "outcome" | "receipt">;
export class OriginalOperations {
  private rows: readonly OriginalRunOperation[] = Object.freeze([]);
  private listeners = new Set<() => void>();
  private receiptLifetimes = new Map<string, () => void>();
  private receiptEpoch = 0;
  private readonly storageKey: string;
  private readIssue: string | null = null;
  constructor(private readonly options: { realm: "named" | "demo"; actorId: string; transport: OperationalTransport; capture: () => ContextLease; storage: OriginalStorage }) {
    this.storageKey = "airline-original-runs-v1:" + options.realm + ":" + options.actorId;
    try {
      const raw = options.storage.getItem(this.storageKey);
      if (raw) {
        const input: unknown = JSON.parse(raw), safe = retainedRunIndexSchema.safeParse(input);
        const values = safe.success ? safe.data : legacyRetainedRunIndexSchema.parse(input).map(record => summary({ ...record, ...(record.receipt ? { outcome: { status: record.receipt.outcome.status } } : {}) }));
        if (values.some(value => value.realm !== options.realm || value.actorId !== options.actorId)) throw Error("This index belongs to another owner.");
        // A recognized old index is sanitized immediately. Its cached observation
        // is never installed as a currently authorized in-memory receipt.
        if (!safe.success) options.storage.setItem(this.storageKey, JSON.stringify(values));
        this.rows = freeze(values.map(record => ({ ...record, message: safeMessage(record) })));
      }
    } catch { this.readIssue = "The stored original index cannot be read. Keep it for recovery before starting another operation."; }
  }
  snapshot = () => this.rows;
  problem = () => this.readIssue;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private notify() { this.rows = freeze(this.rows); for (const listener of this.listeners) listener(); }
  private publish() {
    if (this.readIssue) throw Error(this.readIssue);
    this.options.storage.setItem(this.storageKey, JSON.stringify(this.rows.map(summary)));
    this.notify();
  }
  retain(input: RetainedRunInput) {
    if (this.readIssue) throw Error(this.readIssue);
    if (input.realm !== this.options.realm || input.actorId !== this.options.actorId) throw Error("The original belongs to another actor or credential realm.");
    const envelope = commandEnvelopeSchema.parse(input.envelope), record = structuredClone({ ...input, envelope, state: "uncertain" as const, message: safeMessage({ ...input, state: "uncertain" }) });
    if (this.rows.some(row => row.runId === record.runId && row.envelope.operationId === record.envelope.operationId)) throw Error("This original is already retained.");
    this.rows = [...this.rows, record]; this.publish(); return record;
  }
  private receiptKey(record: OriginalRunOperation) { return record.runId + ":" + record.envelope.operationId; }
  /** Retire observations, while preserving matched terminal interpretation and intent. */
  forgetReceipts(workspaceId?: string) {
    ++this.receiptEpoch;
    this.rows = this.rows.map(record => {
      if (workspaceId && record.workspaceId !== workspaceId) return record;
      const key = this.receiptKey(record); this.receiptLifetimes.get(key)?.(); this.receiptLifetimes.delete(key);
      return { ...summary(record), message: safeMessage(record) };
    });
    this.notify();
  }
  settle(record: OriginalRunOperation, input: unknown, context: ContextLease) {
    const receipt = receiptSchema.parse(input);
    if (receipt.runId !== record.runId || receipt.operationId !== record.envelope.operationId || receipt.command !== record.envelope.command) throw Error("This result does not match the immutable original.");
    if (!context.isCurrent()) throw new StaleContextError();
    const key = this.receiptKey(record); this.receiptLifetimes.get(key)?.(); this.receiptLifetimes.delete(key);
    this.rows = this.rows.map(row => row.runId === record.runId && row.envelope.operationId === record.envelope.operationId ? {
      ...summary(row), state: receipt.outcome.status === "pending" ? "pending" : "terminal", outcome: { status: receipt.outcome.status },
      receipt, message: receipt.outcome.message,
    } : row);
    const retired = () => this.forgetReceipts(record.workspaceId);
    context.signal.addEventListener("abort", retired, { once: true });
    this.receiptLifetimes.set(key, () => context.signal.removeEventListener("abort", retired));
    this.publish();
    if (!context.isCurrent()) throw new StaleContextError();
    return receipt;
  }
  noteUncertain(record: OriginalRunOperation, message: string) {
    this.forgetReceipts(record.workspaceId);
    this.rows = this.rows.map(row => row.runId === record.runId && row.envelope.operationId === record.envelope.operationId && row.state !== "terminal" ? { ...row, state: "uncertain", message } : row); this.publish();
  }
  async resolve(record: OriginalRunOperation): Promise<Receipt | null> {
    if (record.actorId !== this.options.actorId || record.realm !== this.options.realm) throw Error("Use the original actor and credential realm.");
    const context = this.options.capture(), epoch = this.receiptEpoch;
    try {
      if (context.context.actorId !== record.actorId || context.context.realm !== record.realm) throw Error("Use the original actor and credential realm.");
      if (record.realm !== "named") throw Error("The explicit demo owner supplies its developed original lookup adapter.");
      const result = await this.options.transport.request({ method: "GET", path: `/originals/runs/${encodeURIComponent(record.runId)}/operations/${encodeURIComponent(record.envelope.operationId)}`, context, decode: originalRunResultSchema.parse });
      if (result.actorId !== record.actorId || result.workspaceId !== record.workspaceId || result.runId !== record.runId || JSON.stringify(result.envelope) !== JSON.stringify(commandEnvelopeSchema.parse(record.envelope))) throw Error("This result does not match the immutable original actor, scope or body.");
      if (!context.isCurrent() || epoch !== this.receiptEpoch) throw new StaleContextError();
      return this.settle(record, result.receipt, context);
    } catch (failure) {
      this.noteUncertain(record, failure instanceof Error ? failure.message : "The original result cannot be confirmed. Keep the original for recovery.");
      throw failure;
    }
  }
}
