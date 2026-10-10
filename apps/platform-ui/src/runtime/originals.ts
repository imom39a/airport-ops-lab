import { commandEnvelopeSchema, receiptSchema, originalRunResultSchema, retainedOriginalIndexSchema, legacyRetainedRunIndexSchema, retainedRunSummarySchema, retainedNamingSummarySchema, retainedSourceSummarySchema, sourceOperationReceiptSchema, namingMutationReceiptSchema, namingRequestSchema, retainedLocalEditSummarySchema, originalLocalEditResultSchema, retainedPartySummarySchema, retainedTrainingApplySummarySchema, partyOriginalResultSchema, type PartyReceipt, type Receipt, type RetainedRunSummary, type NamingMutationReceipt, type RetainedNamingSummary, type LocalEditReceipt, type SourceOperationReceipt, type SourceOriginalResult } from "@airline/contracts";
import { createPartyClient, createSourceOriginalClient, sourceOriginalEnvelopeDigest, sourceProviderOperationId, StaleContextError, type ContextLease, type OperationalTransport } from "@airline/operational-client";
import type { OriginalRunOperation } from "./contracts";
import { namingApi, namingRoute, matchedNamingRejection } from "./naming-api";
import { namingCredentialDigest, type OriginalNamingOperation, type RetainedNamingInput } from "./naming-original";
import { localEditSummary, localEditMessage, type OriginalLocalEditOperation, type RetainedLocalEditInput } from "./local-original";
import { LocalOriginalObservation } from "./local-original-observation";
import type { OriginalSourceOperation, RetainedSourceInput } from "./source-original";
import { partySummary, partyMessage, type OriginalPartyOperation, type RetainedPartyInput } from "./party-original";
import { trainingSummary, trainingMessage, matchedTrainingReceipt, matchedTrainingOriginal, trainingOriginalAbsent, trainingApplyRefused, type OriginalTrainingApply, type RetainedTrainingApplyInput } from "./training-original";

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
function sourceSummary(record: OriginalSourceOperation) {
  const { kind, realm, actorId, tenantId, workspaceId, envelope, target, naming, state, outcome } = record;
  return retainedSourceSummarySchema.parse({ kind, realm, actorId, tenantId, workspaceId, envelope, target, naming, state, ...(outcome ? { outcome } : {}) });
}
const safeSourceMessage = (record: Pick<OriginalSourceOperation, "state" | "outcome">) => record.state === "terminal" ? record.outcome?.status === "confirmed" ? "The original provider confirmed the request." : "The original request was rejected. Resolve to read current original evidence." : record.state === "pending" ? "The original request is pending. Reconcile its exact identity before another action." : "The original result remains uncertain. Reconcile its exact identity before another action.";

export type OriginalStorage = Pick<Storage, "getItem" | "setItem">;
export type RetainedRunInput = Omit<OriginalRunOperation, "state" | "message" | "outcome" | "receipt">;
export class OriginalOperations {
  private rows: readonly OriginalRunOperation[] = Object.freeze([]);
  private namingRows: readonly OriginalNamingOperation[] = Object.freeze([]);
  private localRows: readonly OriginalLocalEditOperation[] = Object.freeze([]);
  private sourceRows: readonly OriginalSourceOperation[] = Object.freeze([]);
  private partyRows: readonly OriginalPartyOperation[] = Object.freeze([]);
  private trainingRows: readonly OriginalTrainingApply[] = Object.freeze([]);
  private listeners = new Set<() => void>();
  private receiptLifetimes = new Map<string, () => void>();
  private localObservations = new Map<string, LocalOriginalObservation>();
  private trainingLookups = new Map<string, AbortController>();
  private receiptEpoch = 0;
  private namingReceiptEpoch = 0;
  private sourceReceiptEpoch = 0;
  private partyReceiptEpoch = 0;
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
        this.localRows = freeze(values.filter(record => record.kind === "customer-local-edit").map(record => ({ ...record, message: localEditMessage(record) })));
        this.sourceRows = freeze(values.filter(record => record.kind === "source-command").map(record => ({ ...record, message: safeSourceMessage(record) })));
        this.partyRows = freeze(values.filter(record => record.kind === "party-request").map(record => ({ ...record, message: partyMessage(record) })));
        this.trainingRows = freeze(values.filter(record => record.kind === "training-apply").map(record => ({ ...record, message: trainingMessage(record) })));
      }
    } catch { this.readIssue = "The stored original index cannot be read. Keep it for recovery before starting another operation."; }
  }
  snapshot = () => this.rows;
  namingSnapshot = () => this.namingRows;
  localSnapshot = () => this.localRows;
  sourceSnapshot = () => this.sourceRows;
  partySnapshot = () => this.partyRows;
  trainingSnapshot = () => this.trainingRows;
  hasUnresolvedRun(workspaceId: string, runId: string) {
    return [...this.rows, ...this.trainingRows].some(row => row.workspaceId === workspaceId && row.runId === runId && row.state !== "terminal");
  }
  problem = () => this.readIssue;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private notify() { this.rows = freeze(this.rows); this.namingRows = freeze(this.namingRows); this.localRows = freeze(this.localRows); this.sourceRows = freeze(this.sourceRows); this.trainingRows = freeze(this.trainingRows); this.partyRows = freeze(this.partyRows); for (const listener of this.listeners) listener(); }
  private publish() {
    if (this.readIssue) throw Error(this.readIssue);
    this.options.storage.setItem(this.storageKey, JSON.stringify([...this.rows.map(summary), ...this.namingRows.map(namingSummary), ...this.localRows.map(localEditSummary), ...this.sourceRows.map(sourceSummary), ...this.trainingRows.map(trainingSummary), ...this.partyRows.map(partySummary)]));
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
    this.forgetLocalReceipts(workspaceId);
    this.forgetNamingReceipts(workspaceId);
    this.forgetSourceReceipts(workspaceId);
    this.forgetPartyReceipts(workspaceId);
    this.forgetTrainingReceipts(workspaceId);
  }
  private partyReceiptKey(record: OriginalPartyOperation) { return "party:" + record.workspaceId + ":" + record.request.operationId; }
  forgetPartyReceipts(workspaceId?: string) {
    ++this.partyReceiptEpoch;
    this.partyRows = this.partyRows.map(record => {
      if (workspaceId && record.workspaceId !== workspaceId) return record;
      const key = this.partyReceiptKey(record); this.receiptLifetimes.get(key)?.(); this.receiptLifetimes.delete(key);
      return { ...partySummary(record), message: partyMessage(record) };
    });
    this.notify();
  }
  retainParty(input: RetainedPartyInput): OriginalPartyOperation {
    if (this.readIssue) throw Error(this.readIssue);
    if (input.realm !== this.options.realm || input.actorId !== this.options.actorId) throw Error("The party original belongs to another actor or realm.");
    const record = { ...retainedPartySummarySchema.parse({ ...input, state: "uncertain" }), message: partyMessage({ state: "uncertain" }) };
    if (this.partyRows.some(row => row.request.operationId === record.request.operationId)) throw Error("This passenger request is already retained.");
    this.partyRows = [...this.partyRows, structuredClone(record)]; this.publish(); return record;
  }
  private currentParty(record: OriginalPartyOperation, context: ContextLease) {
    if (!context.isCurrent() || record.realm !== this.options.realm || record.actorId !== this.options.actorId || context.context.realm !== record.realm || context.context.actorId !== record.actorId
      || context.context.workspaceId && context.context.workspaceId !== record.workspaceId || context.context.installationId && context.context.installationId !== record.installationId) throw new StaleContextError();
  }
  settleParty(record: OriginalPartyOperation, input: unknown, context: ContextLease): PartyReceipt {
    this.currentParty(record, context);
    const key = this.partyReceiptKey(record), current = this.partyRows.find(row => this.partyReceiptKey(row) === key);
    if (!current || JSON.stringify(current.request) !== JSON.stringify(record.request)) throw Error("Use this owner's unchanged retained passenger request.");
    const result = partyOriginalResultSchema.parse({ state: "retained", realm: record.realm, actorId: record.actorId, tenantId: record.tenantId, workspaceId: record.workspaceId, request: record.request, receipt: input, clientAttribution: null });
    if (result.state !== "retained" || result.receipt.groups.some(group => group.accountNamespace !== record.namespace) || current.groups && JSON.stringify(current.groups) !== JSON.stringify(result.receipt.groups)) throw Error("The receipt does not match the original source and provider groups.");
    const receipt = result.receipt, state = receipt.resolution === "resolved" ? "terminal" as const : receipt.items.some(item => item.status === "unknown") ? "uncertain" as const : "pending" as const;
    this.receiptLifetimes.get(key)?.(); this.receiptLifetimes.delete(key);
    this.partyRows = this.partyRows.map(row => this.partyReceiptKey(row) === key ? { ...partySummary(row), groups: receipt.groups, receipt, state, outcome: receipt.outcome, message: partyMessage({ state, outcome: receipt.outcome }) } : row);
    const retired = () => this.forgetPartyReceipts(record.workspaceId);
    context.signal.addEventListener("abort", retired, { once: true }); this.receiptLifetimes.set(key, () => context.signal.removeEventListener("abort", retired));
    this.publish(); this.currentParty(record, context); return receipt;
  }
  notePartyUncertain(record: OriginalPartyOperation) {
    this.partyRows = this.partyRows.map(row => this.partyReceiptKey(row) === this.partyReceiptKey(record) && row.state !== "terminal" ? { ...partySummary(row), state: "uncertain", message: partyMessage({ state: "uncertain" }) } : row);
    this.publish();
  }
  private async observeParty(record: OriginalPartyOperation, context: ContextLease) {
    this.currentParty(record, context);
    const result = await createPartyClient(this.options.transport, record.workspaceId).original(context, record.request.operationId);
    this.currentParty(record, context);
    if (result.realm !== record.realm || result.actorId !== record.actorId || result.workspaceId !== record.workspaceId || result.tenantId !== record.tenantId) throw Error("The original party observation belongs to another owner or scope.");
    if (result.state === "retained" && (JSON.stringify(result.request) !== JSON.stringify(record.request) || (result.clientAttribution?.clientAttribution?.associationId ?? null) !== (record.naming?.associationId ?? null))) throw Error("The original party envelope or Naming attribution changed.");
    return result;
  }
  async resolveParty(record: OriginalPartyOperation, context = this.options.capture()): Promise<PartyReceipt> {
    const epoch = this.partyReceiptEpoch;
    try {
      const result = await this.observeParty(record, context);
      if (epoch !== this.partyReceiptEpoch) throw new StaleContextError();
      if (result.state === "absent") throw Error("No party was admitted for this original. An explicit resend can revalidate the same request.");
      const receipt = this.settleParty(record, result.receipt, context), key = this.partyReceiptKey(record);
      this.partyRows = this.partyRows.map(row => this.partyReceiptKey(row) === key ? { ...row, observation: result } : row); this.notify(); return receipt;
    } catch (failure) { if (epoch === this.partyReceiptEpoch) { this.forgetPartyReceipts(record.workspaceId); this.notePartyUncertain(record); } throw failure; }
  }
  async resendParty(record: OriginalPartyOperation, context: ContextLease): Promise<PartyReceipt> {
    const result = await this.observeParty(record, context);
    if (result.state === "retained") return this.settleParty(record, result.receipt, context);
    if (record.state === "terminal") throw Error("Recover this finished request instead of submitting it again.");
    return this.settleParty(record, await createPartyClient(this.options.transport, record.workspaceId).submit(context, record.request, record.naming), context);
  }
  private trainingReceiptKey(record: OriginalTrainingApply) { return "training:" + record.runId + ":" + record.request.operationId; }
  forgetTrainingReceipts(workspaceId?: string) {
    this.trainingRows = this.trainingRows.map(record => {
      if (workspaceId && record.workspaceId !== workspaceId) return record;
      const key = this.trainingReceiptKey(record);
      this.trainingLookups.get(key)?.abort(); this.trainingLookups.delete(key);
      this.receiptLifetimes.get(key)?.(); this.receiptLifetimes.delete(key);
      return { ...trainingSummary(record), message: trainingMessage(record) };
    });
    this.notify();
  }
  retainTraining(input: RetainedTrainingApplyInput): OriginalTrainingApply {
    if (this.readIssue) throw Error(this.readIssue);
    if (input.realm !== this.options.realm || input.actorId !== this.options.actorId) throw Error("The original belongs to another actor or credential realm.");
    const record = { ...retainedTrainingApplySummarySchema.parse({ ...input, state: "uncertain" }), message: trainingMessage({ state: "uncertain" }) };
    if (this.trainingRows.some(row => row.runId === record.runId && row.request.operationId === record.request.operationId)) throw Error("This imported change is already retained.");
    this.trainingRows = [...this.trainingRows, structuredClone(record)]; this.publish(); return record;
  }
  private currentTraining(record: OriginalTrainingApply, context: ContextLease) {
    const retained = this.trainingRows.find(row => this.trainingReceiptKey(row) === this.trainingReceiptKey(record));
    if (!retained || JSON.stringify(trainingSummary({ ...record, state: retained.state, outcome: retained.outcome })) !== JSON.stringify(trainingSummary(retained))) throw Error("Use the exact retained imported change input and Naming capture.");
    if (!context.isCurrent() || context.signal.aborted || record.realm !== this.options.realm || record.actorId !== this.options.actorId
      || context.context.realm !== record.realm || context.context.actorId !== record.actorId
      || context.context.tenantId && context.context.tenantId !== record.tenantId || context.context.workspaceId && context.context.workspaceId !== record.workspaceId)
      throw new StaleContextError();
  }
  settleTraining(record: OriginalTrainingApply, input: unknown, context: ContextLease): Receipt {
    const receipt = matchedTrainingReceipt(record, input); this.currentTraining(record, context);
    const key = this.trainingReceiptKey(record), state = receipt.outcome.status === "pending" ? "pending" : "terminal";
    this.receiptLifetimes.get(key)?.(); this.receiptLifetimes.delete(key);
    this.trainingRows = this.trainingRows.map(row => this.trainingReceiptKey(row) === key ? { ...trainingSummary(row), state, outcome: { status: receipt.outcome.status }, receipt, message: trainingMessage({ state, outcome: { status: receipt.outcome.status } }) } : row);
    const retired = () => this.forgetTrainingReceipts(record.workspaceId);
    context.signal.addEventListener("abort", retired, { once: true }); this.receiptLifetimes.set(key, () => context.signal.removeEventListener("abort", retired));
    this.publish(); this.currentTraining(record, context); return receipt;
  }
  noteTrainingUncertain(record: OriginalTrainingApply) {
    this.trainingRows = this.trainingRows.map(row => this.trainingReceiptKey(row) === this.trainingReceiptKey(record) && row.state !== "terminal"
      ? { ...trainingSummary(row), state: "uncertain", outcome: undefined, message: trainingMessage({ state: "uncertain" }) } : row);
    this.publish();
  }
  rejectTraining(record: OriginalTrainingApply, failure: unknown, context: ContextLease) {
    if (!trainingApplyRefused(failure)) return false;
    this.currentTraining(record, context);
    this.trainingRows = this.trainingRows.map(row => this.trainingReceiptKey(row) === this.trainingReceiptKey(record) ? { ...trainingSummary(row), state: "terminal", outcome: { status: "rejected" }, message: trainingMessage({ state: "terminal", outcome: { status: "rejected" } }) } : row);
    this.publish(); return true;
  }
  /** Passive public Original lookup. Only OPERATION_NOT_FOUND permits an explicit exact-input resend. */
  async resolveTraining(record: OriginalTrainingApply, context = this.options.capture()): Promise<Receipt | null> {
    this.currentTraining(record, context);
    if (record.realm !== "named") throw Error("Use the developed explicit demo original adapter for its own realm.");
    const key = this.trainingReceiptKey(record), controller = new AbortController();
    this.trainingLookups.get(key)?.abort(); this.trainingLookups.set(key, controller);
    const lease = { ...context, signal: AbortSignal.any([context.signal, controller.signal]), isCurrent: () => context.isCurrent() && this.trainingLookups.get(key) === controller && !controller.signal.aborted };
    try {
      const result = await this.options.transport.request({ method: "GET", path: `/originals/runs/${encodeURIComponent(record.runId)}/operations/${encodeURIComponent(record.request.operationId)}`, context: lease, decode: originalRunResultSchema.parse });
      this.currentTraining(record, lease);
      const matched = matchedTrainingOriginal(record, result), receipt = this.settleTraining(record, matched.receipt, context);
      this.trainingRows = this.trainingRows.map(row => this.trainingReceiptKey(row) === key ? { ...row, clientAttribution: matched.attribution } : row); this.notify(); return receipt;
    } catch (failure) {
      this.noteTrainingUncertain(record);
      this.currentTraining(record, lease);
      if (trainingOriginalAbsent(failure)) return null;
      throw failure;
    } finally { if (this.trainingLookups.get(key) === controller) this.trainingLookups.delete(key); }
  }
  acknowledgeTraining(record: OriginalTrainingApply) {
    const key = this.trainingReceiptKey(record), retained = this.trainingRows.find(row => this.trainingReceiptKey(row) === key);
    if (!retained || retained.state !== "terminal") throw Error("Resolve the exact imported change before acknowledging a terminal result.");
    this.trainingLookups.get(key)?.abort(); this.trainingLookups.delete(key); this.receiptLifetimes.get(key)?.(); this.receiptLifetimes.delete(key);
    this.trainingRows = this.trainingRows.filter(row => this.trainingReceiptKey(row) !== key); this.publish();
  }
  private sourceReceiptKey(record: OriginalSourceOperation) { return "source:" + record.workspaceId + ":" + record.envelope.operationId; }
  forgetSourceReceipts(workspaceId?: string) {
    ++this.sourceReceiptEpoch;
    this.sourceRows = this.sourceRows.map(record => {
      if (workspaceId && record.workspaceId !== workspaceId) return record;
      const key = this.sourceReceiptKey(record); this.receiptLifetimes.get(key)?.(); this.receiptLifetimes.delete(key);
      return { ...sourceSummary(record), message: safeSourceMessage(record) };
    });
    this.notify();
  }
  retainSource(input: RetainedSourceInput): OriginalSourceOperation {
    if (this.readIssue) throw Error(this.readIssue);
    if (input.realm !== this.options.realm || input.actorId !== this.options.actorId) throw Error("The source original belongs to another actor or credential realm.");
    const record: OriginalSourceOperation = { ...retainedSourceSummarySchema.parse({ ...input, state: "uncertain" }), message: safeSourceMessage({ state: "uncertain" }) };
    if (this.sourceRows.some(row => row.envelope.operationId === record.envelope.operationId)) throw Error("This source original is already retained.");
    this.sourceRows = [...this.sourceRows, structuredClone(record)]; this.publish(); return record;
  }
  private currentSource(record: OriginalSourceOperation, context: ContextLease) {
    if (!context.isCurrent() || record.realm !== this.options.realm || record.actorId !== this.options.actorId || context.context.realm !== record.realm || context.context.actorId !== record.actorId || context.context.workspaceId && context.context.workspaceId !== record.workspaceId) throw new StaleContextError();
  }
  private matchedSource(record: OriginalSourceOperation, input: unknown): SourceOperationReceipt {
    const receipt = sourceOperationReceiptSchema.parse(input);
    if (receipt.operationId !== record.envelope.operationId || receipt.command !== record.envelope.command || receipt.recordId !== record.envelope.recordId || receipt.connectionId !== record.target.connectionId || receipt.configurationVersion !== record.target.configurationVersion || receipt.generation !== record.envelope.generation || receipt.result && receipt.result.recordId !== record.envelope.recordId)
      throw Error("The source result does not match its immutable original identity, route or generation.");
    if (receipt.status === "confirmed" && receipt.result?.gate !== undefined && receipt.result.gate !== record.envelope.payload.gate)
      throw Error("The confirmed source gate does not match its immutable original input.");
    return receipt;
  }
  settleSource(record: OriginalSourceOperation, input: unknown, context: ContextLease): SourceOperationReceipt {
    const receipt = this.matchedSource(record, input); this.currentSource(record, context);
    const key = this.sourceReceiptKey(record), terminal = ["confirmed", "rejected"].includes(receipt.status);
    this.receiptLifetimes.get(key)?.(); this.receiptLifetimes.delete(key);
    this.sourceRows = this.sourceRows.map(row => this.sourceReceiptKey(row) === key ? { ...sourceSummary(row), state: terminal ? "terminal" : receipt.status === "unknown" ? "uncertain" : "pending", outcome: { status: receipt.status }, receipt, message: receipt.message ?? safeSourceMessage({ state: terminal ? "terminal" : "pending", outcome: { status: receipt.status } }) } : row);
    const retired = () => this.forgetSourceReceipts(record.workspaceId);
    context.signal.addEventListener("abort", retired, { once: true }); this.receiptLifetimes.set(key, () => context.signal.removeEventListener("abort", retired));
    this.publish(); this.currentSource(record, context); return receipt;
  }
  noteSourceUncertain(record: OriginalSourceOperation) {
    this.sourceRows = this.sourceRows.map(row => this.sourceReceiptKey(row) === this.sourceReceiptKey(record) && row.state !== "terminal" ? { ...sourceSummary(row), state: "uncertain", message: safeSourceMessage({ state: "uncertain" }) } : row);
    this.publish();
  }
  private async lookupSource(record: OriginalSourceOperation, context: ContextLease): Promise<SourceOriginalResult> {
    this.currentSource(record, context);
    const api = createSourceOriginalClient(this.options.transport, record.workspaceId);
    this.matchedSource(record, await api.receipt(context, record.envelope.operationId));
    return this.matchedSourceObservation(record, await api.original(context, record.envelope.operationId), context);
  }
  private async matchedSourceObservation(record: OriginalSourceOperation, result: SourceOriginalResult, context: ContextLease): Promise<SourceOriginalResult> {
    if (result.realm !== record.realm || result.actorId !== record.actorId || result.tenantId !== record.tenantId || result.workspaceId !== record.workspaceId) throw Error("The source observation belongs to another original owner or scope.");
    if (result.state === "archived") {
      const receipt = this.matchedSource(record, result.receipt);
      if (!["confirmed", "rejected"].includes(receipt.status) || !receipt.detailsArchived || result.envelopeDigest !== await sourceOriginalEnvelopeDigest(record.envelope))
        throw Error("The archived evidence does not match this exact terminal original.");
      this.currentSource(record, context); return result;
    }
    if (JSON.stringify(result.envelope) !== JSON.stringify(record.envelope) || JSON.stringify(result.target) !== JSON.stringify(record.target)) throw Error("The source observation does not match the immutable original body and provider route.");
    const attribution = result.clientAttribution;
    if (attribution && (attribution.actorId !== record.actorId || attribution.tenantId !== record.tenantId || attribution.workspaceId !== record.workspaceId || attribution.operationId !== record.envelope.operationId) || (attribution?.clientAttribution?.associationId ?? null) !== (record.naming?.associationId ?? null)) throw Error("The source attribution does not match its original owner and Naming capture.");
    this.matchedSource(record, result.receipt); return result;
  }
  /** Restore only an observed exact original; this never captures Naming or dispatches. */
  async restoreSource(workspaceId: string, operationId: string, context: ContextLease): Promise<SourceOperationReceipt> {
    if (this.readIssue) throw Error(this.readIssue);
    const epoch = this.sourceReceiptEpoch;
    const current = () => {
      if (!context.isCurrent() || epoch !== this.sourceReceiptEpoch || context.context.realm !== this.options.realm || context.context.actorId !== this.options.actorId || !context.context.credentialReference || context.context.workspaceId && context.context.workspaceId !== workspaceId) throw new StaleContextError();
    };
    current();
    const result = await createSourceOriginalClient(this.options.transport, workspaceId).original(context, operationId);
    current();
    if (result.realm !== this.options.realm || result.actorId !== this.options.actorId || result.workspaceId !== workspaceId || result.receipt.operationId !== operationId || context.context.tenantId && result.tenantId !== context.context.tenantId) throw Error("The source original does not match this actor, credential realm or requested scope.");
    const existing = this.sourceRows.find(row => row.envelope.operationId === operationId);
    if (result.state === "archived" && !existing) throw Error("The original details are archived. This browser has no retained original input to match.");
    const record: OriginalSourceOperation = existing ?? {
      ...retainedSourceSummarySchema.parse({ kind: "source-command", realm: result.realm, actorId: result.actorId, tenantId: result.tenantId, workspaceId,
        ...(result.state === "retained" ? { envelope: result.envelope, target: result.target, naming: result.clientAttribution?.clientAttribution ? { associationId: result.clientAttribution.clientAttribution.associationId, provenance: "retained-attribution" } : null } : {}), state: "uncertain" }),
      message: safeSourceMessage({ state: "uncertain" }),
    };
    if (result.state === "retained") {
      if (result.envelope.operationId !== operationId || result.target.providerOperationId !== await sourceProviderOperationId(result.tenantId, operationId)) throw Error("The source original does not match its requested identity and provider key.");
      if (result.clientAttribution?.clientAttribution && result.clientAttribution.clientAttribution.tenantId !== result.tenantId) throw Error("The original client attribution belongs to another tenant.");
    }
    await this.matchedSourceObservation(record, result, context); current();
    if (!existing) { this.retainSource(sourceSummary(record)); current(); }
    const receipt = this.settleSource(record, result.receipt, context); current();
    const key = this.sourceReceiptKey(record);
    this.sourceRows = this.sourceRows.map(row => this.sourceReceiptKey(row) === key ? { ...row, observation: result } : row); this.notify(); return receipt;
  }
  async resolveSource(record: OriginalSourceOperation, context = this.options.capture()): Promise<SourceOperationReceipt> {
    const epoch = this.sourceReceiptEpoch;
    try {
      const result = await this.lookupSource(record, context); this.currentSource(record, context);
      if (epoch !== this.sourceReceiptEpoch) throw new StaleContextError();
      const receipt = this.settleSource(record, result.receipt, context), key = this.sourceReceiptKey(record);
      this.sourceRows = this.sourceRows.map(row => this.sourceReceiptKey(row) === key ? { ...row, observation: result } : row); this.notify(); return receipt;
    } catch (failure) { this.noteSourceUncertain(record); throw failure; }
  }
  async resumeSource(record: OriginalSourceOperation, context: ContextLease): Promise<SourceOperationReceipt> {
    this.currentSource(record, context);
    const result = await this.lookupSource(record, context);
    if (result.state !== "retained" || result.resumption !== "eligible") throw Error("This original has no authoritative safe unsent Resume admission.");
    const receipt = await createSourceOriginalClient(this.options.transport, record.workspaceId).resume(context, record.envelope.operationId);
    return this.settleSource(record, receipt, context);
  }
  acknowledgeSource(record: OriginalSourceOperation) {
    const current = this.sourceRows.find(row => this.sourceReceiptKey(row) === this.sourceReceiptKey(record));
    if (!current || current.state !== "terminal") throw Error("Resolve the exact original before acknowledging a terminal result.");
    const key = this.sourceReceiptKey(record); this.receiptLifetimes.get(key)?.(); this.receiptLifetimes.delete(key);
    this.sourceRows = this.sourceRows.filter(row => this.sourceReceiptKey(row) !== key); this.publish();
  }
  private localReceiptKey(record: OriginalLocalEditOperation) { return "local:" + record.workspaceId + ":" + record.request.operationId; }
  private forgetLocalReceiptsWhere(matches: (record: OriginalLocalEditOperation) => boolean) {
    for (const record of this.localRows.filter(matches)) {
      const key = this.localReceiptKey(record); this.receiptLifetimes.get(key)?.(); this.receiptLifetimes.delete(key);
      const observation = this.localObservations.get(key); this.localObservations.delete(key); observation?.close();
    }
    this.localRows = this.localRows.map(record => matches(record) ? { ...localEditSummary(record), message: localEditMessage(record) } : record);
    this.notify();
  }
  forgetLocalReceipts(workspaceId?: string) { this.forgetLocalReceiptsWhere(record => !workspaceId || record.workspaceId === workspaceId); }
  closeLocalReceipt(record: OriginalLocalEditOperation) {
    const key = this.localReceiptKey(record);
    this.forgetLocalReceiptsWhere(row => this.localReceiptKey(row) === key);
  }
  resolveLocal(record: OriginalLocalEditOperation): Promise<LocalEditReceipt> { return this.observeLocal(record, "recover"); }
  resendLocal(record: OriginalLocalEditOperation): Promise<LocalEditReceipt> { return this.observeLocal(record, "resend"); }
  private async observeLocal(record: OriginalLocalEditOperation, action: "recover" | "resend"): Promise<LocalEditReceipt> {
    const key = this.localReceiptKey(record), original = this.localRows.find(row => this.localReceiptKey(row) === key);
    if (!original || record.actorId !== this.options.actorId || record.realm !== this.options.realm || JSON.stringify(record.request) !== JSON.stringify(original.request)) throw Error("Use the exact local original retained by this actor and credential realm.");
    if (action === "resend" && original.state === "terminal") throw Error("The original local capture is already confirmed. Recover its receipt instead.");
    let observation = this.localObservations.get(key);
    if (!observation) {
      observation = new LocalOriginalObservation({ record: localEditSummary(original), transport: this.options.transport, parent: this.options.capture(), retired: () => this.closeLocalReceipt(original) });
      this.localObservations.set(key, observation);
    }
    try {
      const result = await (action === "resend" ? observation.resend() : observation.recover());
      if (this.localObservations.get(key) !== observation) throw new StaleContextError();
      return this.settleLocal(original, result.receipt, result.context);
    } catch (failure) {
      if (this.localObservations.get(key) === observation) this.closeLocalReceipt(original);
      this.noteLocalUncertain(original); throw failure;
    }
  }
  retainLocal(input: RetainedLocalEditInput): OriginalLocalEditOperation {
    if (this.readIssue) throw Error(this.readIssue);
    if (input.realm !== this.options.realm || input.actorId !== this.options.actorId) throw Error("The original belongs to another actor or credential realm.");
    const record: OriginalLocalEditOperation = { ...retainedLocalEditSummarySchema.parse({ ...input, state: "uncertain" }), message: localEditMessage({ state: "uncertain" }) };
    if (this.localRows.some(row => row.request.operationId === record.request.operationId)) throw Error("This original local capture is already retained.");
    this.localRows = [...this.localRows, structuredClone(record)]; this.publish(); return record;
  }
  settleLocal(record: OriginalLocalEditOperation, input: unknown, context: ContextLease): LocalEditReceipt {
    const result = originalLocalEditResultSchema.parse({ actorId: record.actorId, request: record.request, receipt: input });
    if (!context.isCurrent() || context.context.realm !== record.realm || context.context.actorId !== record.actorId || context.context.tenantId !== record.tenantId
      || context.context.workspaceId !== record.workspaceId || context.context.installationId !== record.request.scope.installationId || context.context.runId !== (record.request.scope.runId ?? null)) throw new StaleContextError();
    const key = this.localReceiptKey(record); this.receiptLifetimes.get(key)?.(); this.receiptLifetimes.delete(key);
    this.localRows = this.localRows.map(row => this.localReceiptKey(row) === key ? { ...localEditSummary(row), state: "terminal", outcome: { status: "committed" }, receipt: result.receipt, message: localEditMessage({ state: "terminal", outcome: { status: "committed" } }) } : row);
    const retired = () => this.forgetLocalReceipts(record.workspaceId);
    context.signal.addEventListener("abort", retired, { once: true });
    this.receiptLifetimes.set(key, () => context.signal.removeEventListener("abort", retired));
    this.publish();
    if (!context.isCurrent()) throw new StaleContextError();
    return result.receipt;
  }
  noteLocalUncertain(record: OriginalLocalEditOperation, message = localEditMessage({ state: "uncertain" })) {
    this.localRows = this.localRows.map(row => this.localReceiptKey(row) === this.localReceiptKey(record) && row.state !== "terminal" ? { ...localEditSummary(row), message } : row);
    this.publish();
  }
  dispose() { this.forgetReceipts(); this.listeners.clear(); }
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
