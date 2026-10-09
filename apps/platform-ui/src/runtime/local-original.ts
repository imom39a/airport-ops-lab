import { retainedLocalEditSummarySchema, type LocalEditReceipt, type RetainedLocalEditSummary } from "@airline/contracts";

export type OriginalLocalEditOperation = RetainedLocalEditSummary & { receipt?: LocalEditReceipt; message: string | null };
export type RetainedLocalEditInput = Omit<RetainedLocalEditSummary, "state" | "outcome">;
export function localEditSummary(record: OriginalLocalEditOperation): RetainedLocalEditSummary {
  const { kind, realm, actorId, tenantId, workspaceId, sourceGeneration, request, naming, state, outcome } = record;
  return retainedLocalEditSummarySchema.parse({ kind, realm, actorId, tenantId, workspaceId, sourceGeneration, request, naming, state, ...(outcome ? { outcome } : {}) });
}
export const localEditMessage = (record: Pick<RetainedLocalEditSummary, "state" | "outcome">) => record.state === "terminal"
  ? record.outcome?.status === "committed" ? "The original local capture was confirmed." : "The original local capture was rejected."
  : "Local capture result not confirmed. Recover this exact original before another edit.";
