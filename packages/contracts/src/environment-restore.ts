import { z } from "zod";
const witness = {
  requestId: z.uuid(),
  restoreId: z.uuid(),
  runId: z.string().min(1).nullable(),
  bindingGeneration: z.number().int().nonnegative()
};
function exactWitness(value: {
  runId: string | null;
  bindingGeneration: number;
}, context: z.RefinementCtx) {
  if (value.runId !== null && value.bindingGeneration === 0) context.addIssue({
    code: "custom",
    path: ["bindingGeneration"],
    message: "An execution binding has a positive generation."
  });
}
/** null runId explicitly witnesses an environment with no active execution. */
export const environmentRestoreVerifyRequestSchema = z.strictObject(witness).superRefine(exactWitness);
export const environmentRestoreResumeRequestSchema = z.strictObject({
  ...witness,
  verificationId: z.uuid()
}).superRefine(exactWitness);
export const environmentRestoreResumeReceiptSchema = z.strictObject({
  ...witness,
  status: z.literal("resumed"),
  verificationId: z.uuid(),
  simulationTime: z.iso.datetime().nullable(),
  desiredState: z.enum(["running", "paused"]),
  initializedExecution: z.strictObject({
    runId: z.string().min(1),
    bindingGeneration: z.number().int().positive(),
    simulationTime: z.iso.datetime()
  }).optional()
}).superRefine(exactWitness);
export type EnvironmentRestoreVerifyRequest = z.infer<typeof environmentRestoreVerifyRequestSchema>;
export type EnvironmentRestoreResumeRequest = z.infer<typeof environmentRestoreResumeRequestSchema>;
export type EnvironmentRestoreResumeReceipt = z.infer<typeof environmentRestoreResumeReceiptSchema>;
