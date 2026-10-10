import { z } from "zod";

export const AGENT_AUTHORIZATION_CONTRACT_VERSION = 1 as const;
export const AGENT_MANDATE_MAX_DURATION_SECONDS = 1_800;

const id = z.string().min(1).max(160);
const revision = z.number().int().safe().positive();
const expectedRevision = z.number().int().safe().nonnegative();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const instant = z.iso.datetime();
const requestId = z.uuid();
const uniqueIds = z.array(id).max(50).refine(values => new Set(values).size === values.length, "Identities must be unique.");

export const AI_SETUP_PERMISSION_IDS = ["ai.installations.manage"] as const;
export const AI_EXECUTION_PERMISSION_IDS = [
  "ai.context.read",
  "ai.tasks.create",
  "ai.tasks.delegate",
  "ai.tasks.read",
  "ai.tasks.review",
  "ai.tasks.approve",
  "ai.tasks.share",
  "ai.tasks.takeover",
  "ai.core.gate.read",
  "ai.core.gate.resolveSyntheticHold",
  "ai.admin.read",
  "ai.admin.accounts.write",
  "ai.admin.tenants.write",
  "ai.admin.workspaces.write",
  "ai.admin.memberships.write",
  "ai.admin.grants.write",
] as const;
export const AI_PERMISSION_IDS = [...AI_SETUP_PERMISSION_IDS, ...AI_EXECUTION_PERMISSION_IDS] as const;
export const agentSetupPermissionSchema = z.enum(AI_SETUP_PERMISSION_IDS);
export const agentExecutionPermissionSchema = z.enum(AI_EXECUTION_PERMISSION_IDS);
export const agentPermissionSchema = z.enum(AI_PERMISSION_IDS);
export type AgentSetupPermission = z.infer<typeof agentSetupPermissionSchema>;
export type AgentExecutionPermission = z.infer<typeof agentExecutionPermissionSchema>;
export type AgentPermissionId = z.infer<typeof agentPermissionSchema>;

const executionPermissions = z.array(agentExecutionPermissionSchema).max(AI_EXECUTION_PERMISSION_IDS.length)
  .refine(values => new Set(values).size === values.length, "Permissions must be unique.");

export const agentAuthorityTargetKindSchema = z.enum(["platform", "tenant", "workspace"]);
export const agentAuthorityTargetSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("platform") }),
  z.strictObject({ kind: z.literal("tenant"), tenantId: id }),
  z.strictObject({ kind: z.literal("workspace"), tenantId: id, workspaceId: id }),
]);
export type AgentAuthorityTarget = z.infer<typeof agentAuthorityTargetSchema>;
export type AgentAuthorityTargetKind = z.infer<typeof agentAuthorityTargetKindSchema>;

/** These descriptors describe compiled profiles. They do not grant authority. */
export const agentProfileDescriptorSchema = z.strictObject({
  contractVersion: z.literal(AGENT_AUTHORIZATION_CONTRACT_VERSION),
  profileId: id,
  profileVersion: revision,
  label: z.string().min(1).max(120),
  domainId: id,
  authorityTargetKinds: z.array(agentAuthorityTargetKindSchema).min(1).max(3)
    .refine(values => new Set(values).size === values.length, "Target kinds must be unique."),
  executable: z.boolean(),
  admitAuthorization: z.boolean(),
  permissions: executionPermissions,
  allowedEffects: uniqueIds,
}).refine(profile => !profile.admitAuthorization || profile.executable, "A reserved profile cannot admit authorization.");
export type AgentProfileDescriptor = z.infer<typeof agentProfileDescriptorSchema>;

/** No product workflow is executable in the authorization foundation. */
export const RESERVED_AGENT_PROFILE_DESCRIPTORS: readonly AgentProfileDescriptor[] = [
  {
    contractVersion: 1, profileId: "gate-operations.v1", profileVersion: 1,
    label: "Gate operations", domainId: "gate", authorityTargetKinds: ["workspace"],
    executable: false, admitAuthorization: false, permissions: [], allowedEffects: [],
  },
  {
    contractVersion: 1, profileId: "administration.v1", profileVersion: 1,
    label: "Administration", domainId: "administration", authorityTargetKinds: ["platform", "tenant", "workspace"],
    executable: false, admitAuthorization: false, permissions: [], allowedEffects: [],
  },
  {
    contractVersion: 1, profileId: "system-support.v1", profileVersion: 1,
    label: "System support", domainId: "system-support", authorityTargetKinds: ["platform", "tenant", "workspace"],
    executable: false, admitAuthorization: false, permissions: [], allowedEffects: [],
  },
];

// The registered profile must additionally parse the payload with its strict
// compiled codec. An envelope alone never admits a scope or constraint.
const descriptorPayload = z.record(id, z.json())
  .refine(value => Object.keys(value).length <= 50, "Descriptor payload exceeds 50 properties.")
  .refine(value => new TextEncoder().encode(JSON.stringify(value)).length <= 16_384, "Descriptor payload exceeds 16384 bytes.");
export const agentDomainConstraintsSchema = z.strictObject({
  constraintTypeId: id,
  constraintVersion: revision,
  payload: descriptorPayload,
});
export type AgentDomainConstraints = z.infer<typeof agentDomainConstraintsSchema>;
export const agentTaskScopeSchema = z.strictObject({
  scopeTypeId: id,
  scopeVersion: revision,
  payload: descriptorPayload,
});
export type AgentTaskScope = z.infer<typeof agentTaskScopeSchema>;

export const agentSetupGrantSchema = z.strictObject({
  contractVersion: z.literal(AGENT_AUTHORIZATION_CONTRACT_VERSION),
  authorityTarget: agentAuthorityTargetSchema,
  actorId: id,
  profileIds: uniqueIds.refine(values => values.length > 0, "At least one compiled profile is required."),
  delegablePermissions: executionPermissions,
  domainConstraints: agentDomainConstraintsSchema,
  revision,
  revoked: z.boolean(),
});
export type AgentSetupGrant = z.infer<typeof agentSetupGrantSchema>;

export const agentExecutionGrantSchema = z.strictObject({
  contractVersion: z.literal(AGENT_AUTHORIZATION_CONTRACT_VERSION),
  authorityTarget: agentAuthorityTargetSchema,
  installationId: id,
  actorId: id,
  permissions: executionPermissions,
  domainConstraints: agentDomainConstraintsSchema,
  revision,
  revoked: z.boolean(),
});
export type AgentExecutionGrant = z.infer<typeof agentExecutionGrantSchema>;

export const agentInstallationSchema = z.strictObject({
  contractVersion: z.literal(AGENT_AUTHORIZATION_CONTRACT_VERSION),
  id,
  authorityTarget: agentAuthorityTargetSchema,
  profileId: id,
  profileVersion: revision,
  agentActorId: id,
  enabled: z.boolean(),
  revision,
});
export type AgentInstallation = z.infer<typeof agentInstallationSchema>;

export const agentTaskModeSchema = z.enum(["investigate", "resolve"]);
export type AgentTaskMode = z.infer<typeof agentTaskModeSchema>;
const mandateRequestFields = {
  mode: agentTaskModeSchema,
  allowedEffects: uniqueIds,
  durationSeconds: z.number().int().safe().min(1).max(AGENT_MANDATE_MAX_DURATION_SECONDS),
};
const investigateHasNoEffects = (value: { mode: AgentTaskMode; allowedEffects: string[] }) => value.mode !== "investigate" || value.allowedEffects.length === 0;

export const agentMandateSchema = z.strictObject({
  contractVersion: z.literal(AGENT_AUTHORIZATION_CONTRACT_VERSION),
  id,
  taskId: id,
  authorityTarget: agentAuthorityTargetSchema,
  scopeDigest: digest,
  delegatorActorId: id,
  mode: agentTaskModeSchema,
  allowedEffects: uniqueIds,
  issuedAt: instant,
  expiresAt: instant,
  revision,
  taskGeneration: revision,
  state: z.enum(["active", "revoked", "expired"]),
}).superRefine((mandate, context) => {
  if (!investigateHasNoEffects(mandate)) context.addIssue({ code: "custom", path: ["allowedEffects"], message: "An investigate mandate cannot authorize effects." });
  const duration = Date.parse(mandate.expiresAt) - Date.parse(mandate.issuedAt);
  if (!Number.isFinite(duration) || duration <= 0 || duration > AGENT_MANDATE_MAX_DURATION_SECONDS * 1_000)
    context.addIssue({ code: "custom", path: ["expiresAt"], message: "Mandate expiry must follow issue within 30 minutes." });
});
export type AgentMandate = z.infer<typeof agentMandateSchema>;

/** Internal saved admission reference. Never accept this as an HTTP credential. */
export const delegatedPrincipalReferenceSchema = z.strictObject({
  realm: z.literal("agent"),
  authorityTarget: agentAuthorityTargetSchema,
  installationId: id,
  agentActorId: id,
  taskId: id,
  mandateId: id,
  mandateRevision: revision,
  taskGeneration: revision,
});
export type DelegatedPrincipalReference = z.infer<typeof delegatedPrincipalReferenceSchema>;

export const agentAuthorizationStateSchema = z.enum(["active", "stopped", "revoked"]);
export type AgentAuthorizationState = z.infer<typeof agentAuthorizationStateSchema>;
/** Authorization state is separate from the future task execution state machine. */
export const agentAuthorizationSchema = z.strictObject({
  contractVersion: z.literal(AGENT_AUTHORIZATION_CONTRACT_VERSION),
  id,
  authorityTarget: agentAuthorityTargetSchema,
  installationId: id,
  profileId: id,
  profileVersion: revision,
  agentActorId: id,
  scope: agentTaskScopeSchema,
  scopeDigest: digest,
  createdByActorId: id,
  ownerActorId: id,
  authorizationState: agentAuthorizationStateSchema,
  revision,
  generation: revision,
  mandate: agentMandateSchema,
  createdAt: instant,
  updatedAt: instant,
}).superRefine((authorization, context) => {
  const mandate = authorization.mandate;
  if (mandate.taskId !== authorization.id || mandate.scopeDigest !== authorization.scopeDigest
    || JSON.stringify(mandate.authorityTarget) !== JSON.stringify(authorization.authorityTarget)
    || mandate.delegatorActorId !== authorization.ownerActorId)
    context.addIssue({ code: "custom", path: ["mandate"], message: "The mandate must match its exact task, owner, target and scope." });
  if (authorization.agentActorId === authorization.createdByActorId || authorization.agentActorId === authorization.ownerActorId)
    context.addIssue({ code: "custom", path: ["agentActorId"], message: "The agent actor must be distinct from its human creator and owner." });
  if (authorization.authorizationState === "active" && (mandate.state !== "active" || mandate.taskGeneration !== authorization.generation)
    || authorization.authorizationState !== "active" && mandate.state === "active")
    context.addIssue({ code: "custom", path: ["authorizationState"], message: "Active delegation must match the current authorization generation." });
  if (Date.parse(authorization.updatedAt) < Date.parse(authorization.createdAt))
    context.addIssue({ code: "custom", path: ["updatedAt"], message: "Authorization update cannot precede creation." });
});
export type AgentAuthorization = z.infer<typeof agentAuthorizationSchema>;

export const agentInstallationCreateRequestSchema = z.strictObject({
  contractVersion: z.literal(AGENT_AUTHORIZATION_CONTRACT_VERSION),
  requestId,
  authorityTarget: agentAuthorityTargetSchema,
  profileId: id,
  profileVersion: revision,
});
export type AgentInstallationCreateRequest = z.infer<typeof agentInstallationCreateRequestSchema>;
export const agentInstallationUpdateRequestSchema = z.strictObject({
  contractVersion: z.literal(AGENT_AUTHORIZATION_CONTRACT_VERSION),
  requestId,
  expectedRevision: revision,
  enabled: z.boolean(),
});
export type AgentInstallationUpdateRequest = z.infer<typeof agentInstallationUpdateRequestSchema>;
export const agentExecutionGrantRequestSchema = z.strictObject({
  contractVersion: z.literal(AGENT_AUTHORIZATION_CONTRACT_VERSION),
  requestId,
  expectedRevision,
  permissions: executionPermissions,
  domainConstraints: agentDomainConstraintsSchema,
});
export type AgentExecutionGrantRequest = z.infer<typeof agentExecutionGrantRequestSchema>;
export const agentAuthorizationCreateRequestSchema = z.strictObject({
  contractVersion: z.literal(AGENT_AUTHORIZATION_CONTRACT_VERSION),
  requestId,
  authorityTarget: agentAuthorityTargetSchema,
  installationId: id,
  scope: agentTaskScopeSchema,
  ...mandateRequestFields,
}).refine(investigateHasNoEffects, "An investigate mandate cannot authorize effects.");
export type AgentAuthorizationCreateRequest = z.infer<typeof agentAuthorizationCreateRequestSchema>;
export const agentAuthorizationRenewRequestSchema = z.strictObject({
  contractVersion: z.literal(AGENT_AUTHORIZATION_CONTRACT_VERSION),
  requestId,
  expectedRevision: revision,
  ...mandateRequestFields,
}).refine(investigateHasNoEffects, "An investigate mandate cannot authorize effects.");
export type AgentAuthorizationRenewRequest = z.infer<typeof agentAuthorizationRenewRequestSchema>;
export const agentAuthorizationStopRequestSchema = z.strictObject({
  contractVersion: z.literal(AGENT_AUTHORIZATION_CONTRACT_VERSION),
  requestId,
  expectedRevision: revision,
});
export type AgentAuthorizationStopRequest = z.infer<typeof agentAuthorizationStopRequestSchema>;
/** Stop remains available to the current owner without returning protected scope. */
export const agentAuthorizationStopResponseSchema = z.strictObject({
  contractVersion: z.literal(AGENT_AUTHORIZATION_CONTRACT_VERSION),
  id,
  authorizationState: z.literal("stopped"),
  revision,
  generation: revision,
});
export type AgentAuthorizationStopResponse = z.infer<typeof agentAuthorizationStopResponseSchema>;

export const agentExecutionGrantRevokeRequestSchema = agentAuthorizationStopRequestSchema;
export type AgentExecutionGrantRevokeRequest = z.infer<typeof agentExecutionGrantRevokeRequestSchema>;

export const agentCatalogSchema = z.strictObject({
  contractVersion: z.literal(AGENT_AUTHORIZATION_CONTRACT_VERSION),
  authorityTarget: agentAuthorityTargetSchema,
  profiles: z.array(agentProfileDescriptorSchema).max(50),
  installations: z.array(agentInstallationSchema).max(50),
  permissions: z.array(agentPermissionSchema).max(AI_PERMISSION_IDS.length),
});
export type AgentCatalog = z.infer<typeof agentCatalogSchema>;
