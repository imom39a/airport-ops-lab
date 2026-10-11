import { z } from "zod";
import { agentAuthorityTargetSchema, agentCatalogSchema, agentExecutionGrantRequestSchema } from "./authorization.js";
import { grantInputSchema, workspaceInputSchema, workspaceRoleSchema } from "../platform.js";
import { productAccountActionSchema, productAccountInputSchema, productAccountSchema } from "../product-accounts.js";

const id = z.string().min(1).max(160);
const text = z.string().trim().min(1).max(120);
export const ADMINISTRATION_EFFECTS = ["admin.account.create", "admin.account.lifecycle", "admin.tenant.create", "admin.workspace.create", "admin.membership.assign", "admin.membership.withdraw", "admin.grant.assign", "admin.grant.withdraw", "admin.environment.participation", "admin.environment.replace"] as const;
export const administrationEffectSchema = z.enum(ADMINISTRATION_EFFECTS);
export type AdministrationEffect = z.infer<typeof administrationEffectSchema>;
export const administrationConstraintsSchema = z.strictObject({
  constraintTypeId: z.literal("administration.tools"), constraintVersion: z.literal(1),
  payload: z.strictObject({ tools: z.array(administrationEffectSchema).max(10).refine(values => new Set(values).size === values.length) }),
});
const reference = z.union([z.strictObject({ id }), z.strictObject({ fromStep: z.uuid() })]);
export const administrationOperationSchema = z.discriminatedUnion("tool", [
  z.strictObject({ tool: z.literal("admin.account.create"), account: productAccountInputSchema.omit({ password: true }) }),
  z.strictObject({ tool: z.literal("admin.account.lifecycle"), actorId: id, action: productAccountActionSchema, expectedRevision: z.number().int().positive() }),
  z.strictObject({ tool: z.literal("admin.tenant.create"), name: text }),
  z.strictObject({ tool: z.literal("admin.workspace.create"), tenant: reference, workspace: workspaceInputSchema }),
  z.strictObject({ tool: z.literal("admin.membership.assign"), tenant: reference, subject: reference, role: z.enum(["member", "tenant-admin"]) }),
  z.strictObject({ tool: z.literal("admin.membership.withdraw"), tenant: reference, subject: reference }),
  z.strictObject({ tool: z.literal("admin.grant.assign"), workspace: reference, subject: reference, grant: grantInputSchema.omit({ actorId: true }) }),
  z.strictObject({ tool: z.literal("admin.grant.withdraw"), workspace: reference, subject: reference }),
  z.strictObject({ tool: z.literal("admin.environment.participation"), workspace: reference, subject: reference, environmentId: id, role: z.enum(["observer", "airport-agent", "facilitator"]), revoked: z.boolean(), expectedVersion: z.number().int().nonnegative() }),
  z.strictObject({ tool: z.literal("admin.environment.replace"), workspace: reference, environmentId: id, expectedRunId: id, expectedGeneration: z.number().int().positive() }),
]);
export type AdministrationOperation = z.infer<typeof administrationOperationSchema>;
export const administrationStepSchema = z.strictObject({ id: z.uuid(), label: z.string().min(1).max(300), needsSecret: z.boolean(), operation: administrationOperationSchema });
export type AdministrationStep = z.infer<typeof administrationStepSchema>;
export const administrationQuestionSchema = z.strictObject({ id: z.uuid(), prompt: z.string().min(1).max(300), choices: z.array(z.strictObject({ value: id, label: z.string().min(1).max(240) })).max(100) });
export const administrationReceiptSchema = z.strictObject({
  stepId: z.uuid(), tool: administrationEffectSchema, agentActorId: id, delegatorActorId: id, approverActorId: id,
  mandateId: id, authorizationId: id, intentDigest: z.string().regex(/^[a-f0-9]{64}$/),
  resourceId: id.optional(), summary: z.string().min(1).max(300), committedAt: z.iso.datetime(),
});
export type AdministrationReceipt = z.infer<typeof administrationReceiptSchema>;
export const administrationTaskSchema = z.strictObject({
  contractVersion: z.literal(1), id: z.uuid(), ownerActorId: id, installationId: id, authorityTarget: agentAuthorityTargetSchema,
  executionTaskId: z.uuid().optional(),
  agentActorId: id, goal: z.string().min(1).max(1000), revision: z.number().int().positive(),
  status: z.enum(["planning", "needs-input", "awaiting-approval", "needs-secret", "ready", "running", "completed", "blocked", "stopped"]),
  steps: z.array(administrationStepSchema).max(8), planDigest: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  question: administrationQuestionSchema.nullable(), receipts: z.array(administrationReceiptSchema).max(8),
  discovery: z.array(productAccountSchema).max(100), problem: z.string().max(300).nullable(), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
});
export type AdministrationTask = z.infer<typeof administrationTaskSchema>;
export const administrationTaskListSchema = z.strictObject({ tasks: z.array(administrationTaskSchema).max(20) });
export const administrationTaskCreateSchema = z.strictObject({ requestId: z.uuid(), installationId: id, goal: z.string().trim().min(1).max(1000) });
export const administrationTaskAnswerSchema = z.strictObject({ requestId: z.uuid(), expectedRevision: z.number().int().positive(), questionId: z.uuid(), answer: z.string().trim().min(1).max(254) });
export const administrationTaskApproveSchema = z.strictObject({ requestId: z.uuid(), expectedRevision: z.number().int().positive(), planDigest: z.string().regex(/^[a-f0-9]{64}$/) });
export const administrationTaskExecuteSchema = z.strictObject({ expectedRevision: z.number().int().positive(), planDigest: z.string().regex(/^[a-f0-9]{64}$/), secrets: z.array(z.strictObject({ stepId: z.uuid(), password: z.string().min(12).max(128) })).max(2) });
export const administrationTaskStopSchema = z.strictObject({ requestId: z.uuid(), expectedRevision: z.number().int().positive() });
export const administrationTaskStopAckSchema = z.strictObject({ id: z.uuid(), status: z.literal("stopped") });
export const administrationAgentCatalogSchema = z.strictObject({ catalog: agentCatalogSchema, modelConfigured: z.boolean() });
export const administrationOfflineInstallSchema = z.strictObject({
  authorityTarget: agentAuthorityTargetSchema, profileId: z.literal("administration.v1"), enabled: z.boolean(),
  permissions: agentExecutionGrantRequestSchema.shape.permissions, domainConstraints: administrationConstraintsSchema,
  expectedInstallationRevision: z.number().int().nonnegative(), expectedGrantRevision: z.number().int().nonnegative(),
});

// Model proposals contain selectors, never credentials, receipts or authorization.
const selector = z.string().trim().min(1).max(160).optional();
const accountSelector = z.string().trim().min(1).max(254).optional();
export const administrationModelIntentSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("onboard"), name: selector, username: selector, email: accountSelector, tenant: selector, workspace: selector, role: workspaceRoleSchema.optional() }),
  z.strictObject({ kind: z.literal("create-tenant"), name: selector }),
  z.strictObject({ kind: z.literal("create-workspace"), tenant: selector, name: selector, mode: workspaceInputSchema.shape.mode.optional(), airlines: workspaceInputSchema.shape.airlines.optional(), stations: workspaceInputSchema.shape.stations.optional() }),
  z.strictObject({ kind: z.enum(["assign-membership", "withdraw-membership"]), tenant: selector, account: accountSelector, role: z.enum(["member", "tenant-admin"]).optional() }),
  z.strictObject({ kind: z.enum(["assign-grant", "withdraw-grant"]), workspace: selector, account: accountSelector, role: workspaceRoleSchema.optional(), airlines: grantInputSchema.shape.airlines.optional(), stations: grantInputSchema.shape.stations.optional(), capabilities: grantInputSchema.shape.capabilities }),
  z.strictObject({ kind: z.literal("environment-participation"), workspace: selector, account: accountSelector, role: z.enum(["observer", "airport-agent", "facilitator"]).optional(), revoked: z.boolean() }),
  z.strictObject({ kind: z.literal("replace-environment"), workspace: selector }),
  z.strictObject({ kind: z.literal("account-lifecycle"), account: accountSelector, action: productAccountActionSchema.optional() }),
  z.strictObject({ kind: z.literal("discover"), query: z.string().max(100).optional() }),
]);
export const administrationModelProposalSchema = z.strictObject({ intents: z.array(administrationModelIntentSchema).min(1).max(8) });
export type AdministrationModelProposal = z.infer<typeof administrationModelProposalSchema>;
export type AdministrationModelIntent = z.infer<typeof administrationModelIntentSchema>;
