import { z } from "zod";
import { connectedCommandSchema } from "./integrations.js";
import { sourceConnectionSchema, sourceInstallationSchema, sourceSnapshotSchema } from "./sources.js";
import { operationClientAttributionSchema } from "./operational-attribution.js";

const id = z.string().min(1).max(200);
export const sourceOperationStatusSchema = z.enum(["localaccepted", "dispatched", "externallyaccepted", "confirmed", "rejected", "unknown"]);
const code = z.string().regex(/^[A-Z0-9_]{1,80}$/);
const transitionEvidence = z.object({
  configurationFingerprint: id.optional(), providerOperationId: z.string().regex(/^[a-f0-9]{32}$/).optional(),
  providerStatus: z.enum(["not-found", "confirmed", "rejected", "accepted", "unknown"]).optional(), sourceRevision: z.number().int().positive().nullable().optional(),
  explicitResume: z.boolean().optional(), realm: z.enum(["product", "legacy"]).optional(),
  originalCredentialDigest: z.string().regex(/^[a-f0-9]{32}$/).optional(), previousDispatchCredentialDigest: z.string().regex(/^[a-f0-9]{32}$/).optional(), currentDispatchCredentialDigest: z.string().regex(/^[a-f0-9]{32}$/).optional(),
});
/** Existing connected receipt grammar, with bounded disposable dispatch evidence. */
export const sourceOperationReceiptSchema = z.object({
  operationId: z.uuid(), command: z.literal("setGate"), recordId: id, status: sourceOperationStatusSchema,
  connectionId: id, configurationVersion: z.number().int().positive(), generation: z.number().int().nonnegative(),
  code: code.optional(), message: z.string().max(1000).optional(),
  result: z.object({ recordId: id, gate: z.string().max(12).nullable().optional(), sourceRevision: z.number().int().positive() }).strict().optional(),
  createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
  dispatchAdmission: z.enum(["not-sent", "io-started", "legacy-unknown"]).optional(), attempts: z.number().int().nonnegative().optional(), nextAttemptAt: z.iso.datetime().optional(),
  mappingVersion: z.number().int().positive().optional(), policyVersion: z.number().int().positive().optional(), configurationFingerprint: id.optional(), detailsArchived: z.boolean().optional(),
  transitions: z.array(z.object({ actorId: id, created: z.number().int().nonnegative(), status: sourceOperationStatusSchema, code: code.nullable(), attempt: z.number().int().nonnegative(), evidence: transitionEvidence }).strict()).max(10000).optional(),
});
export const sourceOriginalTargetSchema = z.object({
  connectionId: id, profileId: id, namespace: id, installation: sourceInstallationSchema.strict(),
  configurationVersion: z.number().int().positive(), configurationFingerprint: id, mappingVersion: z.number().int().positive(), policyVersion: z.number().int().positive(),
  externalId: id, operatingSubjectId: id, airline: id, station: id, providerOperationId: z.string().regex(/^[a-f0-9]{32}$/),
}).strict();
const owner = { realm: z.enum(["named", "demo"]), actorId: id, tenantId: id, workspaceId: id };
const naming = z.union([
  z.object({ associationId: id, captureReference: id }).strict(),
  z.object({ associationId: id, provenance: z.literal("retained-attribution") }).strict(),
]).nullable();
/** One safe original intent. Neither credentials nor protected receipt values are persisted. */
export const retainedSourceSummarySchema = z.object({
  kind: z.literal("source-command"), ...owner, envelope: connectedCommandSchema, target: sourceOriginalTargetSchema, naming,
  state: z.enum(["uncertain", "pending", "terminal"]), outcome: z.object({ status: sourceOperationStatusSchema }).strict().optional(),
}).strict().superRefine((record, context) => {
  if (record.state === "terminal" && !["confirmed", "rejected"].includes(record.outcome?.status ?? "") || record.state === "pending" && (!record.outcome || ["confirmed", "rejected", "unknown"].includes(record.outcome.status))) context.addIssue({ code: "custom", message: "The retained source state does not match its bounded interpretation." });
});
/** Additive exact-original observation. Bare connected receipt GET remains compatible. */
export const sourceOriginalResultSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("retained"), ...owner, envelope: connectedCommandSchema, target: sourceOriginalTargetSchema,
    clientAttribution: operationClientAttributionSchema.nullable(), receipt: sourceOperationReceiptSchema, resumption: z.enum(["eligible", "unavailable"]),
  }).strict(),
  z.object({ state: z.literal("archived"), ...owner, envelopeDigest: z.string().regex(/^[a-f0-9]{32}$/), receipt: sourceOperationReceiptSchema }).strict(),
]);
export type SourceOperationReceipt = z.infer<typeof sourceOperationReceiptSchema>;
export type SourceOriginalTarget = z.infer<typeof sourceOriginalTargetSchema>;
export type RetainedSourceSummary = z.infer<typeof retainedSourceSummarySchema>;
export type SourceOriginalResult = z.infer<typeof sourceOriginalResultSchema>;

/** Existing original-discovery and evidence protocols. Values remain current-scope projections. */
export const sourceOriginalPageSchema = z.object({ operations: z.array(sourceOperationReceiptSchema).max(100), nextCursor: id.nullable() });
const retentionCount = z.number().int().min(1).max(10000);
export const sourceRetentionPolicySchema = z.object({
  auditEntries: retentionCount, diagnosticEntries: retentionCount, viewEntries: retentionCount,
  completedOperationDetails: retentionCount, operationTransitions: retentionCount, callbackEntries: retentionCount,
}).strict();
export const sourceRetentionResultSchema = z.object({ retention: sourceRetentionPolicySchema,
  protectedClasses: z.array(z.enum(["unresolvedRequests", "operationIdentities", "currentRecords"])).max(3),
});
export const sourceAuditEntrySchema = z.object({ created: z.iso.datetime(), code: id, actorId: id,
  subject: id.nullable(), connectionId: id.nullable(), details: z.record(z.string(), z.json()),
});
export const sourceOriginalAuditSchema = z.object({ entries: z.array(sourceAuditEntrySchema).max(100) });
const count = z.number().int().nonnegative();
export const sourceEvidenceSchema = z.object({
  workspaceId: id,
  limits: z.object({ maxRequestsPerTenantMinute: count, maxConcurrentRequestsPerTenant: count, maxResponseBytes: count,
    maxRecordsPerClass: count, retainedAuditEntries: count, retainedQuarantineEntries: count, unresolvedOperationsPerPage: count }),
  usage: z.object({ tenant: z.object({ requestsThisMinute: count, inFlight: count }) }),
  retention: sourceRetentionPolicySchema,
  storage: z.object({ views: count, operationIdentities: count, detailedTerminalOperations: count }),
  operations: z.array(sourceOperationReceiptSchema).max(100), clientAttributions: z.array(operationClientAttributionSchema).max(200),
  source: z.object({ generation: count, connectionId: id.nullable(), ready: z.boolean() }),
  connections: z.array(sourceConnectionSchema), audit: z.array(sourceAuditEntrySchema).max(100),
  quarantine: z.array(z.object({ created: count, code: id, connectionId: id.nullable() })).max(100), snapshot: sourceSnapshotSchema,
});
export type SourceOriginalPage = z.infer<typeof sourceOriginalPageSchema>;
export type SourceRetentionPolicy = z.infer<typeof sourceRetentionPolicySchema>;
export type SourceOriginalAudit = z.infer<typeof sourceOriginalAuditSchema>;
export type SourceEvidence = z.infer<typeof sourceEvidenceSchema>;
