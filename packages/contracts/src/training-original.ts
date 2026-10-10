import { z } from "zod";
import { trainingApplyInputSchema } from "./platform.js";

const id = z.string().min(1).max(200);
/** The server derives a command at admission. Retain its exact input, not a guessed command. */
export const retainedTrainingApplySummarySchema = z.strictObject({
  kind: z.literal("training-apply"), realm: z.enum(["named", "demo"]), actorId: id, tenantId: id, workspaceId: id, runId: id,
  sourceGeneration: z.number().int().nonnegative(), importedRecordId: id, syntheticFlightId: id,
  request: trainingApplyInputSchema, naming: z.strictObject({ associationId: id, captureReference: id }).nullable(),
  state: z.enum(["uncertain", "pending", "terminal"]),
  outcome: z.strictObject({ status: z.enum(["committed", "rejected", "pending"]) }).optional(),
}).superRefine((record, context) => {
  if (record.state === "pending" && record.outcome?.status !== "pending" || record.state === "terminal" && (!record.outcome || record.outcome.status === "pending") || record.state === "uncertain" && record.outcome)
    context.addIssue({ code: "custom", message: "The retained training input does not match its result interpretation." });
});
export type RetainedTrainingApplySummary = z.infer<typeof retainedTrainingApplySummarySchema>;
