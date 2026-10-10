import { z } from "zod";

const id = z.string().min(1).max(160);
const revision = z.number().int().safe().positive();

/** Server-supplied effect attribution. This record is never an authentication input. */
export const agentExecutionAttributionSchema = z.strictObject({
  contractVersion: z.literal(1),
  taskId: id,
  attemptId: id,
  actionId: id,
  proposalId: id,
  proposalRevision: revision,
  proposalDigest: z.string().regex(/^[a-f0-9]{64}$/),
  decisionId: id,
  mandateId: id,
  mandateRevision: revision,
  taskGeneration: revision,
  agentActorId: id,
  agentInstallationId: id,
  profileId: id,
  profileVersion: revision,
  delegatorActorId: id,
  reviewerActorId: id.optional(),
  approverActorId: id,
  reviewId: id.optional(),
});
export type AgentExecutionAttribution = z.infer<typeof agentExecutionAttributionSchema>;

export const syntheticHoldSchema = z.strictObject({ code: id, kind: z.literal("synthetic"), reason: z.string().min(1).max(500) });

/** The compiled Gate effect has no employee workstation or reader authority. */
export const delegatedHoldCommandSchema = z.strictObject({
  schemaVersion: z.literal(1),
  operationId: z.uuid(),
  command: z.literal("resolveHold"),
  expected: z.strictObject({ passengerLegRevision: revision }),
  payload: z.strictObject({ passengerLegId: id, reason: z.string().trim().min(3).max(500) }),
  executionContext: z.strictObject({
    kind: z.literal("agent"),
    taskId: id,
    actionId: id,
    flightLegId: id,
    capturedHold: syntheticHoldSchema,
    procedureId: z.literal("gate.synthetic-review.v1"),
    procedureVersion: z.literal(1),
    attribution: agentExecutionAttributionSchema,
  }),
}).superRefine((value, context) => {
  const { attribution } = value.executionContext;
  if (value.executionContext.taskId !== attribution.taskId || value.executionContext.actionId !== attribution.actionId)
    context.addIssue({ code: "custom", message: "Delegated execution identities differ." });
  if (!attribution.reviewId || attribution.reviewerActorId !== attribution.delegatorActorId || attribution.approverActorId !== attribution.delegatorActorId)
    context.addIssue({ code: "custom", message: "The Gate pilot requires owner review and approval." });
});
export type DelegatedHoldCommandEnvelope = z.infer<typeof delegatedHoldCommandSchema>;
