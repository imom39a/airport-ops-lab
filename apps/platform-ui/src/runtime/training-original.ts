import { clientAttributionSchema, originalRunResultSchema, receiptSchema, retainedTrainingApplySummarySchema, type ClientAttribution, type Receipt, type RetainedTrainingApplySummary } from "@airline/contracts";
import { RequestError } from "@airline/operational-client";

export type OriginalTrainingApply = RetainedTrainingApplySummary & { receipt?: Receipt; clientAttribution?: ClientAttribution | null; message: string };
export type RetainedTrainingApplyInput = Omit<RetainedTrainingApplySummary, "state" | "outcome">;
export function trainingSummary(record: OriginalTrainingApply): RetainedTrainingApplySummary {
  const { kind, realm, actorId, tenantId, workspaceId, runId, sourceGeneration, importedRecordId, syntheticFlightId, request, naming, state, outcome } = record;
  return retainedTrainingApplySummarySchema.parse({ kind, realm, actorId, tenantId, workspaceId, runId, sourceGeneration, importedRecordId, syntheticFlightId, request, naming, state, ...(outcome ? { outcome } : {}) });
}
export const trainingMessage = (record: Pick<RetainedTrainingApplySummary, "state" | "outcome">) => record.state === "terminal"
  ? record.outcome?.status === "committed" ? "Imported change confirmed" : "Imported change rejected"
  : record.state === "pending" ? "Imported change pending" : "Imported change result not confirmed. Resolve this exact original before another action in its run.";

export function matchedTrainingReceipt(record: OriginalTrainingApply, input: unknown): Receipt {
  const receipt = receiptSchema.parse(input);
  if (receipt.runId !== record.runId || receipt.operationId !== record.request.operationId || !["changeGate", "changeGateAndDelay"].includes(receipt.command))
    throw Error("The imported change receipt does not match its original run, identity or supported command.");
  return receipt;
}
export function matchedTrainingOriginal(record: OriginalTrainingApply, input: unknown) {
  const result = originalRunResultSchema.parse(input), envelope = result.envelope;
  if (envelope.command !== "changeGate" && envelope.command !== "changeGateAndDelay") throw Error("The observed imported change has an unsupported derived command.");
  if (result.actorId !== record.actorId || result.workspaceId !== record.workspaceId || result.runId !== record.runId
    || envelope.operationId !== record.request.operationId || envelope.workstationId !== record.request.workstationId
    || JSON.stringify(envelope.expected) !== JSON.stringify(record.request.expected)
    || envelope.payload.flightLegId !== record.syntheticFlightId)
    throw Error("The observed imported change does not match its immutable owner, run, input or synthetic flight.");
  const receipt = matchedTrainingReceipt(record, result.receipt);
  if (receipt.command !== envelope.command) throw Error("The imported receipt belongs to another derived command.");
  const attribution = result.clientAttribution === null ? null : clientAttributionSchema.parse(result.clientAttribution);
  if ((attribution?.associationId ?? null) !== (record.naming?.associationId ?? null) || attribution && attribution.tenantId !== record.tenantId)
    throw Error("The imported change attribution does not match its original Naming capture or tenant.");
  return { receipt, attribution };
}
function failureCode(failure: unknown): string | null {
  if (!(failure instanceof RequestError) || !failure.response || typeof failure.response !== "object") return null;
  if ("code" in failure.response && typeof failure.response.code === "string") return failure.response.code;
  if ("error" in failure.response && failure.response.error && typeof failure.response.error === "object" && "code" in failure.response.error && typeof failure.response.error.code === "string") return failure.response.error.code;
  return null;
}
export const trainingOriginalAbsent = (failure: unknown) => failure instanceof RequestError && failure.status === 404 && failureCode(failure) === "OPERATION_NOT_FOUND";
/** Only these existing validation refusals precede saving an original or dispatching a command. */
export const trainingApplyRefused = (failure: unknown) => failure instanceof RequestError && failure.status === 422 && ["TRAINING_IMPORT_REQUIRED", "TRAINING_IMPORT_UNSUPPORTED", "TRAINING_CHANGE_REQUIRES_NEW_RUN", "IMPORT_UNCHANGED"].includes(failureCode(failure) ?? "");
