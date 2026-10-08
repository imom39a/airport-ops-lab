import { commandEnvelopeSchema, receiptSchema, originalRunResultSchema, retainedOriginalIndexSchema, legacyRetainedRunIndexSchema, retainedRunSummarySchema, retainedNamingSummarySchema, namingMutationReceiptSchema, namingRequestSchema, type Receipt, type RetainedRunSummary, type NamingMutationReceipt, type RetainedNamingSummary } from "@airline/contracts";
import { StaleContextError, type ContextLease, type OperationalTransport } from "@airline/operational-client";
import type { OriginalRunOperation } from "./contracts";
import { namingApi, namingRoute, matchedNamingRejection } from "./naming-api";
import { namingCredentialDigest, type OriginalNamingOperation, type RetainedNamingInput } from "./naming-original";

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
function namingSummary(record: OriginalNamingOperation): RetainedNamingSummary {
  const { kind, realm, actorId, tenantId, workspaceId, credentialDigest, request, browserReferenceId, state, outcome } = record;
  return retainedNamingSummarySchema.parse({ kind, realm, actorId, tenantId, workspaceId, credentialDigest, request, browserReferenceId, state, ...(outcome ? { outcome } : {}) });
}
const safeNamingMessage = (record: Pick<RetainedNamingSummary, "state" | "outcome">) => record.state === "terminal" ? record.outcome?.status === "rejected" ? "The original naming change was rejected before any effect." : "The original naming change was confirmed." : "Naming result not confirmed. Resolve this exact original before another naming change.";

export type OriginalStorage = Pick<Storage, "getItem" | "setItem">;
export type RetainedRunInput = Omit<OriginalRunOperation, "state" | "message" | "outcome" | "receipt">;
export class OriginalOperations {
  private rows: readonly OriginalRunOperation[] = Object.freeze([]);
  private namingRows: readonly OriginalNamingOperation[] = Object.freeze([]);
  private listeners = new Set<() => void>();
  private receiptLifetimes = new Map<string, () => void>();
  private receiptEpoch = 0;
  private namingReceiptEpoch = 0;
  private readonly storageKey: string;
  private readIssue: string | null = null;
  constructor(private readonly options: { realm: "named" | "demo"; actorId: string; transport: OperationalTransport; capture: () => ContextLease; storage: OriginalStorage }) {
    this.storageKey = "airline-original-runs-v1:" + options.realm + ":" + options.actorId;
    try {
      const raw = options.storage.getItem(this.storageKey);
      if (raw) {
        const input: unknown = JSON.parse(raw), safe = retainedOriginalIndexSchema.safeParse(input);
        const values = safe.success ? safe.data : legacyRetainedRunIndexSchema.parse(input).map(record => summary({ ...record, ...(record.receipt ? { outcome: { status: record.receipt.outcome.status } } : {}) }));
        if (values.some(value => value.realm !== options.realm || value.actorId !== options.actorId)) throw Error("This index belongs to another owner.");
        // A recognized old index is sanitized immediately. Its cached observation
        // is never installed as a currently authorized in-memory receipt.
        if (!safe.success) options.storage.setItem(this.storageKey, JSON.stringify(values));
        this.rows = freeze(values.filter(record => record.kind === "run-command").map(record => ({ ...record, message: safeMessage(record) })));
        this.namingRows = freeze(values.filter(record => record.kind === "naming-request").map(record => ({ ...record, message: safeNamingMessage(record) })));
      }
    } catch { this.readIssue = "The stored original index cannot be read. Keep it for recovery before starting another operation."; }
  }
  snapshot = () => this.rows;
  namingSnapshot = () => this.namingRows;
  problem = () => this.readIssue;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private notify() { this.rows = freeze(this.rows); this.namingRows = freeze(this.namingRows); for (const listener of this.listeners) listener(); }
  private publish() {
    if (this.readIssue) throw Error(this.readIssue);
    this.options.storage.setItem(this.storageKey, JSON.stringify([...this.rows.map(summary), ...this.namingRows.map(namingSummary)]));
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
    this.forgetNamingReceipts(workspaceId);
  }
  forgetNamingReceipts(workspaceId?: string) {
    ++this.namingReceiptEpoch;
    this.namingRows = this.namingRows.map(record => {
      if (workspaceId && record.workspaceId !== workspaceId) return record;
      const key = this.namingReceiptKey(record); this.receiptLifetimes.get(key)?.(); this.receiptLifetimes.delete(key);
      return { ...namingSummary(record), message: safeNamingMessage(record) };
    });
    this.notify();
  }
  retainNaming(input: RetainedNamingInput) {
    if (this.readIssue) throw Error(this.readIssue);
    if (input.realm !== this.options.realm || input.actorId !== this.options.actorId) throw Error("The original belongs to another actor or credential realm.");
    const record: OriginalNamingOperation = { ...retainedNamingSummarySchema.parse({ ...input, state: "uncertain" }), message: safeNamingMessage({ state: "uncertain" }) };
    if (this.namingRows.some(row => row.request.input.operationId === record.request.input.operationId)) throw Error("This original naming request is already retained.");
    this.namingRows = [...this.namingRows, structuredClone(record)]; this.publish(); return record;
  }
  private namingReceiptKey(record: OriginalNamingOperation) { return "naming:" + record.workspaceId + ":" + record.request.input.operationId; }
  settleNaming(record: OriginalNamingOperation, input: unknown, context: ContextLease): NamingMutationReceipt {
    const receipt = namingMutationReceiptSchema.parse(input);
    if (receipt.operationId !== record.request.input.operationId || receipt.action !== record.request.action) throw Error("This naming result does not match the immutable original action and identity.");
    if ("targetId" in record.request && (!("id" in receipt.value) || receipt.value.id !== record.request.targetId)) throw Error("This naming result belongs to another target.");
    if ("tenantId" in receipt.value && receipt.value.tenantId !== record.tenantId) throw Error("This naming result belongs to another tenant scope.");
    if (receipt.action === "association.save") {
      const value = receipt.value;
      if (record.request.action !== "association.save" || value.workspaceId !== record.workspaceId || value.profile.tenantId !== record.tenantId || value.position && value.position.tenantId !== record.tenantId) throw Error("This naming association belongs to another tenant or workspace scope.");
      if (value.profile.id !== record.request.input.profileId || record.request.input.associationId && value.associationId !== record.request.input.associationId || value.browserReferenceId !== record.browserReferenceId) throw Error("This naming association belongs to another original profile or browser target.");
    }
    if (receipt.action === "profile.create.fixed" && record.request.action === "profile.create.fixed" && receipt.value.servicePositionId !== record.request.input.servicePositionId) throw Error("This fixed profile belongs to another original position target.");
    if (receipt.action === "profile.update" && record.request.action === "profile.update" && record.request.input.servicePositionId && receipt.value.servicePositionId !== record.request.input.servicePositionId) throw Error("This profile update belongs to another original position target.");
    if (receipt.action === "association.forget" && record.request.action === "association.forget" && record.request.input.expectedAssociationId !== undefined && receipt.value.forgottenAssociationId !== record.request.input.expectedAssociationId) throw Error("This naming forget belongs to another original association target.");
    if (!context.isCurrent() || context.context.realm !== record.realm || context.context.actorId !== record.actorId) throw new StaleContextError();
    const key = this.namingReceiptKey(record); this.receiptLifetimes.get(key)?.(); this.receiptLifetimes.delete(key);
    this.namingRows = this.namingRows.map(row => this.namingReceiptKey(row) === key ? { ...namingSummary(row), state: "terminal", outcome: { status: "committed" }, receipt, message: safeNamingMessage({ state: "terminal" }) } : row);
    const retired = () => this.forgetReceipts(record.workspaceId);
    context.signal.addEventListener("abort", retired, { once: true });
    this.receiptLifetimes.set(key, () => context.signal.removeEventListener("abort", retired));
    this.publish();
    if (!context.isCurrent()) throw new StaleContextError();
    return receipt;
  }
  noteNamingUncertain(record: OriginalNamingOperation, message = safeNamingMessage({ state: "uncertain" })) {
    this.namingRows = this.namingRows.map(row => this.namingReceiptKey(row) === this.namingReceiptKey(record) && row.state !== "terminal" ? { ...namingSummary(row), message } : row);
    this.publish();
  }
  rejectNaming(record: OriginalNamingOperation, failure: unknown, context: ContextLease) {
    if (!matchedNamingRejection(failure, record.request)) return false;
    if (!context.isCurrent() || context.context.realm !== record.realm || context.context.actorId !== record.actorId || context.context.workspaceId !== record.workspaceId) throw new StaleContextError();
    this.namingRows = this.namingRows.map(row => this.namingReceiptKey(row) === this.namingReceiptKey(record) ? { ...namingSummary(row), state: "terminal", outcome: { status: "rejected" }, message: "The original naming change was rejected before any effect." } : row);
    this.publish(); return true;
  }
  private async lookupNaming(record: OriginalNamingOperation, context: ContextLease) {
    if (record.actorId !== this.options.actorId || record.realm !== this.options.realm || context.context.actorId !== record.actorId || context.context.realm !== record.realm) throw Error("Use the original actor and credential realm.");
    const result = await namingApi(this.options.transport, record.workspaceId).original(context, record.request.input.operationId);
    if (result.operationId !== record.request.input.operationId || result.actorId !== record.actorId || result.tenantId !== record.tenantId || result.workspaceId !== record.workspaceId) throw Error("This naming result belongs to another original owner or scope.");
    if (result.state === "committed" && (JSON.stringify(result.request) !== JSON.stringify(namingRequestSchema.parse(record.request)) || result.browserReferenceId !== record.browserReferenceId)) throw Error("This naming result does not match the immutable original body, targets or browser reference.");
    return result;
  }
  async resolveNaming(record: OriginalNamingOperation): Promise<NamingMutationReceipt | null> {
    const context = this.options.capture(), epoch = this.namingReceiptEpoch;
    try {
      const result = await this.lookupNaming(record, context);
      if (!context.isCurrent() || epoch !== this.namingReceiptEpoch) throw new StaleContextError();
      if (result.state === "absent") { this.noteNamingUncertain(record, "The original is currently absent. Explicit retry requires the same current credential and browser context."); return null; }
      return this.settleNaming(record, result.receipt, context);
    } catch (failure) { this.noteNamingUncertain(record); throw failure; }
  }
  async replayNaming(record: OriginalNamingOperation, context: ContextLease): Promise<NamingMutationReceipt> {
    if (context.context.moduleId !== "client-naming" || context.context.workspaceId !== record.workspaceId || !context.context.credentialReference || !context.isCurrent()) throw new StaleContextError();
    const digest = await namingCredentialDigest(context.context.credentialReference);
    if (!context.isCurrent()) throw new StaleContextError();
    if (digest !== record.credentialDigest) throw Error("A different credential can reconcile committed results, but cannot replay this original fresh request.");
    const api = namingApi(this.options.transport, record.workspaceId), result = await this.lookupNaming(record, context);
    if (result.state === "committed") return this.settleNaming(record, result.receipt, context);
    if (record.request.action === "association.save" || record.request.action === "association.forget") {
      const current = await api.current(context);
      if (current.reference.browserReferenceId !== record.browserReferenceId) throw Error("The original browser reference changed. Keep the original for reconciliation.");
    }
    if (!context.isCurrent()) throw new StaleContextError();
    try {
      const receipt = await api.mutation(context, namingRoute(record.request), record.request.input);
      return this.settleNaming(record, receipt, context);
    } catch (failure) { this.rejectNaming(record, failure, context); throw failure; }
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
