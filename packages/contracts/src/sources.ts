import { z } from "zod";
import { connectedRecordSchema, sourceRecordSchema } from "./integrations.js";

const id = z.string().min(1);
const strings = z.array(z.string());
const version = z.number().int().positive();
const checkpoint = z.object({ epoch: id, cursor: z.number().int().nonnegative() });
export const sourceHealthSchema = z.object({
  state: id, code: z.string().optional(), lastSuccessAt: z.string().optional(), upstreamObservedAt: z.string().optional(),
  connectivity: z.string().optional(), lastTestAt: z.string().optional(), failureStreak: z.number().optional(),
  ageMs: z.number().nullable().optional(), maximumAgeMs: z.number().optional(), stale: z.boolean().optional(), backlog: z.number().nullable().optional(),
});
export const sourceInstallationSchema = z.object({ id, environment: z.enum(["controlled", "sandbox", "production"]), namespace: id });
export const sourceConnectionSchema = z.object({
  id, workspaceId: id, tenantId: id, profileId: id, label: id, namespace: id, adapterId: id,
  installation: sourceInstallationSchema,
  configurationVersion: version, mappingVersion: version, policyVersion: version,
  configurationFingerprint: id, profileFingerprint: id, ownedCapabilities: strings,
  generation: z.number().int().nonnegative(), active: z.boolean(), ingestionPaused: z.boolean(), dispatchPaused: z.boolean(), ready: z.boolean(),
  observationReady: z.boolean().optional(), observationCoverage: z.enum(["complete", "partial"]).optional(),
  checkpoint: checkpoint.nullable(), observationPublicationId: z.string().optional(), localObservationRevision: z.number().optional(), preparedObservationRevision: z.number().optional(), preparedAuthorityCheckpoint: checkpoint.nullable().optional(),
  health: sourceHealthSchema, usage: z.object({ requests: z.number(), failures: z.number() }), capabilities: strings, airlines: strings, stations: strings,
});
const manifestSchema = z.object({
  protocol: id, mappingVersion: version, policyVersion: version, syncMode: z.enum(["replay", "snapshot-only"]),
  supportedCapabilities: strings, supportedMappingVersions: z.array(version), mappings: z.record(z.string(), z.string()),
  reads: z.record(z.string(), z.array(sourceRecordSchema.shape.kind)), fields: z.record(z.string(), strings),
  actions: z.record(z.string(), z.object({ kind: sourceRecordSchema.shape.kind, fields: strings, requires: strings, minimumRequestsPerMinute: z.number() })),
  synchronization: z.object({ snapshot: z.string(), changes: z.string(), ordering: z.string(), deletions: z.string() }),
  recovery: z.object({ idempotency: z.string(), lookup: z.boolean() }),
  callback: z.object({ signatureHeader: z.string(), maxAgeMs: z.number(), maxBytes: z.number() }),
  authentication: z.object({ scheme: z.string() }), rateHints: z.object({ maximumConcurrentRequestsPerConnection: z.number(), defaultRequestsPerMinute: z.number() }),
});
export const sourceCatalogSchema = z.object({ profiles: z.array(z.object({ id, label: id, protocol: id, namespace: id, capabilities: strings, airlines: strings, stations: strings, manifest: manifestSchema, maxRequestsPerMinute: z.number() })), connections: z.array(sourceConnectionSchema) });
const owner = { capability: id, airline: id, station: id, connectionId: id };
export const sourceBindingSchema = z.object({ ...owner, namespace: id, installation: sourceInstallationSchema, ready: z.boolean(), available: z.boolean(), dispatchPaused: z.boolean(), health: sourceHealthSchema, freshness: z.object({ ageMs: z.number().nullable(), maximumAgeMs: z.number(), stale: z.boolean() }), configurationVersion: version, configurationFingerprint: id, mappingVersion: version, policyVersion: version });
export const sourceSnapshotSchema = z.object({ workspaceId: id, generation: z.number().int().nonnegative(), ready: z.boolean(), connectionId: id.nullable(), records: z.array(connectedRecordSchema), cursor: z.object({ generation: z.number().int().nonnegative(), sequence: z.number().int().nonnegative(), viewId: id }), bindings: z.array(sourceBindingSchema), capabilities: strings, canAdmin: z.boolean(), canOperate: z.boolean(), sourceHealth: sourceHealthSchema, ingestionPaused: z.boolean(), dispatchPaused: z.boolean() });
const scope = z.object({ airlines: strings, stations: strings });
const versions = z.object({ active: version.nullable(), activeVersions: z.array(version), candidate: version });
export const sourceComparisonSchema = z.object({
  candidateConnectionId: id, activeConnectionId: id.nullable(), activeConnectionIds: strings, ready: z.boolean(),
  identity: z.object({ namespaceChanged: z.boolean(), missing: strings, added: strings }), differences: z.array(z.object({ identity: id, fields: strings })),
  coverage: z.object({ active: z.record(z.string(), z.number()), candidate: z.record(z.string(), z.number()) }), scope: z.object({ active: scope.nullable(), candidate: scope }),
  mapping: versions, policy: versions, capabilities: z.object({ active: strings, candidate: strings }), configurationFingerprint: id, currentBindings: z.array(z.object(owner)),
  activation: z.object({ mode: z.enum(["operational", "observations", "unavailable"]), eligibleCapabilities: strings, observationReady: z.boolean(), coverage: z.enum(["complete", "partial", "unknown"]), health: sourceHealthSchema, ingestionPaused: z.boolean() }),
  authority: z.object({ reviewRequired: z.boolean(), epochChanged: z.boolean(), activeCheckpoint: checkpoint.nullable(), candidateCheckpoint: checkpoint.nullable(), preparedAgainst: checkpoint.nullable(), candidateInventory: z.object({ revision: z.number().nullable(), preparedAgainst: z.number().nullable(), currentRevision: z.number() }).nullable() }),
  recovery: z.object({ idempotency: z.string(), lookup: z.boolean() }), supportedMappings: z.array(version), supportedPolicyVersion: version, reviewFingerprint: id,
});
export const sourcePreviewSchema = z.object({ complete: z.boolean(), records: z.array(connectedRecordSchema), errors: strings, diagnostics: z.array(z.object({ code: id, externalId: z.string().optional(), kind: z.string().optional(), fields: strings.optional() })), comparison: sourceComparisonSchema, checkpoint: checkpoint.nullable(), publicationId: z.string().optional() });
export const sourceTestSchema = z.object({ ok: z.literal(true), connection: sourceConnectionSchema });
export const sourceChangedSchema = z.object({ connection: sourceConnectionSchema, snapshot: sourceSnapshotSchema });
export const sourceStatusSchema = sourceSnapshotSchema.pick({ workspaceId: true, generation: true, connectionId: true, ready: true, sourceHealth: true, bindings: true, ingestionPaused: true, dispatchPaused: true }).extend({ viewId: id });
export const sourceFrameSchema = z.object({ snapshot: sourceSnapshotSchema });
export type SourceConnection = z.infer<typeof sourceConnectionSchema>;
export type SourceCatalog = z.infer<typeof sourceCatalogSchema>;
export type SourceSnapshot = z.infer<typeof sourceSnapshotSchema>;
export type SourceStatus = z.infer<typeof sourceStatusSchema>;
export type SourceComparison = z.infer<typeof sourceComparisonSchema>;
export type SourcePreview = z.infer<typeof sourcePreviewSchema>;
