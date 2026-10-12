import { z } from "zod";
import { agentAuthorityTargetSchema, agentMandateSchema, agentTaskModeSchema, agentTaskScopeSchema } from "./authorization.js";

const id = z.string().min(1).max(160);
const uuid = z.uuid();
const revision = z.number().int().safe().positive();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const instant = z.iso.datetime();
export const agentTaskPayloadSchema = z.record(id, z.json()).refine(value =>
  Object.keys(value).length <= 50 && new TextEncoder().encode(JSON.stringify(value)).length <= 16_384,
"Use a bounded registered payload.");
export const agentTypedValueSchema = z.strictObject({ typeId: id, version: revision, payload: agentTaskPayloadSchema });
export type AgentTypedValue = z.infer<typeof agentTypedValueSchema>;
export const agentTaskStatusSchema = z.enum(["queued", "running", "waiting_input", "waiting_approval", "waiting_source", "reconciling", "suspended", "completed", "partial", "failed", "canceled"]);
export type AgentTaskStatus = z.infer<typeof agentTaskStatusSchema>;
export const agentTaskExecutionSchema = z.strictObject({
  contractVersion: z.literal(1), taskId: uuid, attemptId: uuid, actionId: uuid,
  agentActorId: id, agentInstallationId: uuid, profileId: id, profileVersion: revision,
  delegatorActorId: id, mandateId: uuid, mandateRevision: revision, taskGeneration: revision,
  proposalId: uuid, proposalRevision: revision, proposalDigest: digest, decisionId: uuid, approverActorId: id,
  reviewId: uuid.optional(), reviewerActorId: id.optional(),
});
export type AgentTaskExecution = z.infer<typeof agentTaskExecutionSchema>;
export const agentReviewRequestSchema = z.strictObject({
  id: uuid, reviewTypeId: id, reviewVersion: revision, label: z.string().min(1).max(160),
  payload: agentTaskPayloadSchema, dependenciesDigest: digest, generation: revision, expiresAt: instant,
});
export const agentTaskReviewSchema = z.strictObject({
  id: uuid, requestId: uuid, reviewRequestId: uuid, taskId: uuid, reviewerActorId: id,
  reviewTypeId: id, reviewVersion: revision, payload: agentTaskPayloadSchema,
  dependenciesDigest: digest, generation: revision, createdAt: instant, expiresAt: instant,
  state: z.enum(["active", "consumed", "invalidated"]), consumedActionId: uuid.nullable(),
});
export type AgentTaskReview = z.infer<typeof agentTaskReviewSchema>;
export const agentTaskProposalSchema = z.strictObject({
  id: uuid, revision, taskId: uuid, operationId: uuid, toolId: id, toolVersion: revision,
  input: agentTaskPayloadSchema, presentation: agentTypedValueSchema,
  dependenciesDigest: digest, reviewId: uuid.nullable(),
  mandateId: uuid, mandateRevision: revision, generation: revision,
  recipeInputRevision: revision, recipeInputDigest: digest,
  digest, expiresAt: instant, state: z.enum(["prepared", "approved", "rejected", "invalidated", "consumed"]),
  planId: uuid.optional(), stepId: uuid.optional(), planOrdinal: revision.optional(),
});
export type AgentTaskProposal = z.infer<typeof agentTaskProposalSchema>;
export const agentTaskDecisionSchema = z.strictObject({
  id: uuid, taskId: uuid, proposalId: uuid, proposalRevision: revision, proposalDigest: digest,
  mandateId: uuid, mandateRevision: revision, approverActorId: id, decision: z.enum(["approve", "reject"]),
  createdAt: instant, expiresAt: instant, state: z.enum(["active", "consumed", "invalidated"]), actionId: uuid.nullable(),
});
export type AgentTaskDecision = z.infer<typeof agentTaskDecisionSchema>;
export const agentTaskActionSchema = z.strictObject({
  id: uuid, taskId: uuid, attemptId: uuid, proposalId: uuid, operationId: uuid,
  toolId: id, toolVersion: revision, state: z.enum(["prepared", "admitted", "dispatching", "pending", "effect_unknown", "committed", "rejected", "abandoned"]),
  intent: agentTypedValueSchema, intentDigest: digest, receipt: agentTypedValueSchema.nullable(),
  execution: agentTaskExecutionSchema, createdAt: instant, updatedAt: instant,
}).refine(action => action.state !== "committed" || action.receipt !== null, "A committed local action requires its original receipt.");
export type AgentTaskAction = z.infer<typeof agentTaskActionSchema>;
export const agentActionOriginalSchema = z.strictObject({ taskId: uuid, actionId: uuid, operationId: uuid, state: agentTaskActionSchema.shape.state, receipt: agentTypedValueSchema.nullable() });
export const agentActionOriginalSummarySchema = agentActionOriginalSchema.omit({ receipt: true }).extend({ toolId: id });
/** One authorized action per response prevents sibling disclosure across later awaits. */
export const agentOriginalPublicationWitnessSchema = z.strictObject({ taskId: uuid, actionId: uuid, token: digest });
export const agentOriginalPublicationSchema = z.array(agentOriginalPublicationWitnessSchema).min(1).max(26);
export const agentOriginalPublicationCurrentSchema = z.strictObject({ current: z.literal(true) });
export type AgentOriginalPublicationWitness = z.infer<typeof agentOriginalPublicationWitnessSchema>;
export const agentActionOriginalListSchema = z.strictObject({ entries: z.array(agentActionOriginalSummarySchema).max(1), nextCursor: z.string().regex(/^[1-9]\d{0,15}:(?:[0-9]|[12][0-9]|3[0-2])$/).nullable(), publicationWitness: agentOriginalPublicationWitnessSchema.nullable() }).refine(value => value.entries.length === 0 ? value.publicationWitness === null : value.publicationWitness?.taskId === value.entries[0]!.taskId && value.publicationWitness.actionId === value.entries[0]!.actionId, "Original publication must bind the exact admitted action.");
export type AgentActionOriginal = z.infer<typeof agentActionOriginalSchema>;
export type AgentActionOriginalSummary = z.infer<typeof agentActionOriginalSummarySchema>;
export const agentTaskArtifactSchema = z.strictObject({ id: uuid, taskId: uuid, artifactTypeId: id, artifactVersion: revision, payload: agentTaskPayloadSchema, createdAt: instant });
export type AgentTaskArtifact = z.infer<typeof agentTaskArtifactSchema>;
export const agentTaskCriterionSchema = z.strictObject({ id, status: z.enum(["satisfied", "handed_off", "not_applicable", "unresolved"]), reason: z.string().min(1).max(500) });
export const agentTaskAllowedActionSchema = z.enum(["review", "approve", "reject", "input", "pause", "cancel", "resume", "renew", "execute"]);
export const agentTaskPlanSchema = z.strictObject({ id: uuid, taskId: uuid, generation: revision, mandateId: uuid, mandateRevision: revision,
  recipeInputRevision: revision, recipeInputDigest: digest, proposalIds: z.array(uuid).min(1).max(8), presentation: agentTypedValueSchema,
  digest, state: z.enum(["prepared", "approved", "rejected", "invalidated", "consumed"]), expiresAt: instant });
export const agentTaskInputRequestSchema = z.strictObject({
  id: uuid, inputTypeId: id, inputVersion: revision, label: z.string().min(1).max(160),
  payload: agentTaskPayloadSchema, generation: revision, dependenciesDigest: digest, expiresAt: instant,
});
export const agentTaskViewSchema = z.strictObject({
  contractVersion: z.literal(1), taskId: uuid, authorityTarget: agentAuthorityTargetSchema,
  installationId: uuid, profileId: id, profileVersion: revision, recipeId: id, recipeVersion: revision,
  scope: agentTaskScopeSchema, recipeInput: agentTaskPayloadSchema, recipeInputRevision: revision,
  createdByActorId: id, ownerActorId: id, agentActorId: id, goal: z.string().min(1).max(2_000),
  mode: agentTaskModeSchema, mandate: agentMandateSchema, revision, generation: revision,
  status: agentTaskStatusSchema, stopRequested: z.boolean(), requestedTerminalStatus: z.enum(["canceled", "suspended"]).nullable(),
  disposition: z.enum(["resolved", "needs_human", "no_change"]).nullable(), attentionReason: z.string().max(500).nullable(),
  reviewRequests: z.array(agentReviewRequestSchema).max(8), reviews: z.array(agentTaskReviewSchema).max(32),
  inputRequests: z.array(agentTaskInputRequestSchema).max(8), proposals: z.array(agentTaskProposalSchema).max(32),
  plans: z.array(agentTaskPlanSchema).max(16).default([]),
  decisions: z.array(agentTaskDecisionSchema).max(32), actions: z.array(agentTaskActionSchema).max(32),
  artifacts: z.array(agentTaskArtifactSchema).max(32), completionCriteria: z.array(agentTaskCriterionSchema).max(32),
  allowedActions: z.array(agentTaskAllowedActionSchema).max(8), createdAt: instant, updatedAt: instant, viewId: digest,
});
export type AgentTaskView = z.infer<typeof agentTaskViewSchema>;
export const agentTaskListSchema = z.strictObject({ tasks: z.array(agentTaskViewSchema).max(50), nextCursor: z.string().nullable(), viewId: digest });
export const agentTaskMutationAckSchema = z.strictObject({ contractVersion: z.literal(1), taskId: uuid, revision, generation: revision, status: agentTaskStatusSchema, outcomeId: uuid.nullable() });
export type AgentTaskMutationAck = z.infer<typeof agentTaskMutationAckSchema>;
/** SHA-256 of this string identifies the exact parsed HTTP mutation. */
export function canonicalAgentTaskRequest(method: string, path: string, body: unknown): string {
  const canonical = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
    if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
    return JSON.stringify(value) ?? "null";
  };
  return canonical({ method, path, body });
}
const requestFields = { contractVersion: z.literal(1), requestId: uuid };
const mutationFields = { ...requestFields, expectedRevision: revision };
const mandateFields = { mode: agentTaskModeSchema, durationSeconds: z.number().int().min(1).max(1_800), allowedEffects: z.array(id).max(16) };
export const agentTaskCreateSchema = z.strictObject({
  ...requestFields, installationId: uuid, authorityTarget: agentAuthorityTargetSchema, profileId: id,
  scope: agentTaskScopeSchema, goal: z.string().trim().min(1).max(2_000),
  recipeId: id, recipeVersion: revision, recipeInput: agentTaskPayloadSchema,
  mode: agentTaskModeSchema, mandate: z.strictObject({ durationSeconds: mandateFields.durationSeconds, allowedEffects: mandateFields.allowedEffects }),
});
export type AgentTaskCreate = z.infer<typeof agentTaskCreateSchema>;
export const agentTaskScopeResolveSchema = z.strictObject({ contractVersion: z.literal(1), profileId: id, authorityTarget: agentAuthorityTargetSchema, payload: agentTaskPayloadSchema });
export const agentTaskReviewSubmitSchema = z.strictObject({ ...mutationFields, reviewRequestId: uuid, reviewTypeId: id, reviewVersion: revision, payload: agentTaskPayloadSchema });
export const agentTaskDecisionSubmitSchema = z.strictObject({ ...mutationFields, proposalId: uuid, proposalRevision: revision, proposalDigest: digest, mandateId: uuid, mandateRevision: revision, planDigest: digest.optional(), decision: z.enum(["approve", "reject"]) });
export const agentTaskInputSubmitSchema = z.strictObject({ ...mutationFields, inputRequestId: uuid, inputTypeId: id, inputVersion: revision, payload: agentTaskPayloadSchema });
export const agentTaskControlSchema = z.discriminatedUnion("action", [
  z.strictObject({ ...mutationFields, action: z.literal("pause") }),
  z.strictObject({ ...mutationFields, action: z.literal("cancel") }),
  z.strictObject({ ...mutationFields, action: z.literal("resume") }),
  z.strictObject({ ...mutationFields, action: z.literal("renew"), ...mandateFields, expectedMandateRevision: revision, expectedRecipeInputRevision: revision, recipeControlInput: agentTaskPayloadSchema }),
]);
export type AgentTaskControl = z.infer<typeof agentTaskControlSchema>;
export const agentTaskExecuteSchema = z.strictObject({ ...mutationFields, generation: revision, mandateId: uuid, mandateRevision: revision,
  planDigest: digest.nullable(), inputs: z.array(z.strictObject({ proposalId: uuid, proposalDigest: digest,
    inputTypeId: id, inputVersion: revision, payload: agentTaskPayloadSchema })).max(2) });
export const agentTaskRequestFenceSchema = z.strictObject({ contractVersion: z.literal(1), authorityTarget: agentAuthorityTargetSchema, requestDigest: digest, routeFamily: id.optional(), taskId: uuid.optional() });
export const agentTaskRequestOutcomeSchema = z.strictObject({
  contractVersion: z.literal(1), requestId: uuid, requestDigest: digest,
  state: z.enum(["admitted", "fenced", "tombstone"]), taskId: uuid.nullable(), outcomeId: uuid.nullable(),
  resultingRevision: revision.nullable(), absenceProvesNoEffect: z.boolean(),
});
export type AgentTaskRequestOutcome = z.infer<typeof agentTaskRequestOutcomeSchema>;
export const agentTaskActivitySchema = z.strictObject({ sequence: revision, taskId: uuid, kind: id, actorKind: z.enum(["human", "agent", "system"]), actorId: id, referenceIds: z.array(id).max(8), createdAt: instant });
export type AgentTaskActivity = z.infer<typeof agentTaskActivitySchema>;
export const agentTaskNoticeSchema = z.strictObject({ taskId: uuid, sequence: revision, revision, kind: z.enum(["changed", "scope_revoked", "resync_required"]), referenceIds: z.array(id).max(8) });
export type AgentTaskNotice = z.infer<typeof agentTaskNoticeSchema>;
