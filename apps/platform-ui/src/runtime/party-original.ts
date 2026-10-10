import { retainedPartySummarySchema, type RetainedPartySummary, type PartyReceipt, type PartyOriginalResult } from "@airline/contracts";
import type { ContextLease } from "@airline/operational-client";

export type OriginalPartyOperation = RetainedPartySummary & { receipt?: PartyReceipt; observation?: PartyOriginalResult; message: string };
export type RetainedPartyInput = Omit<RetainedPartySummary, "state" | "outcome">;
export const partySummary = (record: OriginalPartyOperation) => {
  const { kind, realm, actorId, tenantId, workspaceId, installationId, namespace, request, naming, groups, state, outcome } = record;
  return retainedPartySummarySchema.parse({ kind, realm, actorId, tenantId, workspaceId, installationId, namespace, request, naming, ...(groups ? { groups } : {}), state, ...(outcome ? { outcome } : {}) });
};
export const partyMessage = (record: Pick<RetainedPartySummary, "state" | "outcome">) => record.state === "terminal" ? "The original party has finished. Each item retains its own outcome." : "Recover this exact passenger request before starting another party action.";
export interface PartyOriginalOperationsController {
  partySnapshot(): readonly OriginalPartyOperation[];
  subscribe(listener: () => void): () => void;
  retainParty(input: RetainedPartyInput): OriginalPartyOperation;
  settleParty(record: OriginalPartyOperation, input: unknown, context: ContextLease): PartyReceipt;
  notePartyUncertain(record: OriginalPartyOperation): void;
  resolveParty(record: OriginalPartyOperation, context?: ContextLease): Promise<PartyReceipt>;
  resendParty(record: OriginalPartyOperation, context: ContextLease): Promise<PartyReceipt>;
  forgetPartyReceipts(workspaceId?: string): void;
}
