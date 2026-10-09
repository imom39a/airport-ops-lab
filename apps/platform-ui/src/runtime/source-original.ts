import type { RetainedSourceSummary, SourceOperationReceipt, SourceOriginalResult } from "@airline/contracts";
import type { ContextLease } from "@airline/operational-client";

export type OriginalSourceOperation = RetainedSourceSummary & { receipt?: SourceOperationReceipt; observation?: SourceOriginalResult; message: string };
export type RetainedSourceInput = Omit<RetainedSourceSummary, "state" | "outcome">;
/** An explicit source protocol inside the existing actor/realm original owner. */
export interface SourceOriginalOperationsController {
  sourceSnapshot(): readonly OriginalSourceOperation[];
  subscribe(listener: () => void): () => void;
  problem(): string | null;
  retainSource(input: RetainedSourceInput): OriginalSourceOperation;
  settleSource(record: OriginalSourceOperation, receipt: unknown, context: ContextLease): SourceOperationReceipt;
  noteSourceUncertain(record: OriginalSourceOperation): void;
  resolveSource(record: OriginalSourceOperation, context?: ContextLease): Promise<SourceOperationReceipt>;
  restoreSource(workspaceId: string, operationId: string, context: ContextLease): Promise<SourceOperationReceipt>;
  resumeSource(record: OriginalSourceOperation, context: ContextLease): Promise<SourceOperationReceipt>;
  acknowledgeSource(record: OriginalSourceOperation): void;
  forgetSourceReceipts(workspaceId?: string): void;
}
