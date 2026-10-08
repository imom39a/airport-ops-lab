import { z } from "zod";

const id = z.string().min(1).max(200);
const label = z.string().min(1).max(200);
const mutation = { operationId: z.string().uuid() };
const stations = z.array(z.string().regex(/^(?:[A-Z]{3}|\*)$/)).min(1).max(50);
export const profileInputSchema = z.object({
  ...mutation, kind: z.enum(["fixed", "portable"]), friendlyLabel: label.optional(),
  servicePositionId: id.optional(), stations: stations.optional(),
}).strict();
export const profileUpdateInputSchema = z.object({
  ...mutation, expectedRevision: z.number().int().positive(), friendlyLabel: label.nullable().optional(), servicePositionId: id.optional(),
}).strict();
export const namingRetireInputSchema = z.object({ ...mutation, expectedRevision: z.number().int().positive() }).strict();
export const associationInputSchema = z.object({
  ...mutation, profileId: id, station: z.string().regex(/^[A-Z]{3}$/), associationId: id.optional(),
  expectedRevision: z.number().int().positive().optional(), expectedBrowserRevision: z.number().int().nonnegative(),
}).strict();
export const forgetAssociationInputSchema = z.object({
  ...mutation, expectedAssociationId: id.nullable().optional(), expectedRevision: z.number().int().positive().optional(),
  expectedBrowserRevision: z.number().int().nonnegative(),
}).strict();
export const fixedPositionInputSchema = z.object({
  ...mutation, station: z.string().regex(/^[A-Z]{3}$/), terminalId: id, terminalLabel: label,
  terminalAlias: z.string().regex(/^T[A-Z0-9]{2}$/), locationId: id, locationLabel: label,
  locationKind: z.enum(["gate", "lobby"]), locationAlias: z.string().regex(/^[A-Z0-9]{5}$/),
  position: z.number().int().min(1).max(99),
}).strict();
export interface NamingAirport { code: string; name: string; timeZone: string }
export interface TerminalMapping { id: string; station: string; label: string; alias: string }
export interface LocationMapping { id: string; station: string; terminalId: string; label: string; kind: "gate" | "lobby"; alias: string }
export interface ServicePosition {
  id: string; tenantId: string; station: string; terminalId: string; terminalLabel: string; terminalAlias: string;
  locationId: string; locationLabel: string; locationKind: "gate" | "lobby"; locationAlias: string;
  position: number; code: string; lifecycle: "active" | "retired"; revision: number;
}
export interface ClientProfile {
  id: string; tenantId: string; kind: "fixed" | "portable"; code: string; friendlyLabel?: string;
  servicePositionId?: string; stations: string[]; lifecycle: "active" | "retired"; revision: number;
}
export interface ClientAssociation {
  associationId: string; workspaceId: string; revision: number; profile: ClientProfile; position: ServicePosition | null;
  station: string; captureReference: string;
  browserReferenceId?: string; bindingRevision?: number;
}
export interface ClientAttribution {
  tenantId: string; profileId: string; kind: "fixed" | "portable"; code: string; friendlyLabel?: string;
  servicePositionId?: string; associationId: string; associationRevision: number; station: string;
  terminalId?: string; terminalLabel?: string; locationId?: string; locationLabel?: string;
}
export interface NamingRegistry {
  contractVersion: 1; airports: NamingAirport[]; terminals: TerminalMapping[]; locations: LocationMapping[];
  positions: ServicePosition[]; profiles: ClientProfile[]; canAdmin: boolean; canRegister: boolean;
}
export interface ForgottenAssociation { forgottenAssociationId: string | null }
export interface BrowserNamingReference { browserReferenceId: string; bindingRevision: number; associationId: string | null; revision: number | null }
export interface NamingMutationReceipt { operationId: string; action: NamingRequest["action"]; value: ServicePosition | ClientProfile | ClientAssociation | ForgottenAssociation }

const revision = z.number().int().positive();
const lifecycle = z.enum(["active", "retired"]);
export const namingAirportSchema = z.strictObject({ code: z.string().regex(/^[A-Z]{3}$/), name: label, timeZone: label });
export const terminalMappingSchema = z.strictObject({ id, station: z.string().regex(/^[A-Z]{3}$/), label, alias: z.string().regex(/^T[A-Z0-9]{2}$/) });
export const locationMappingSchema = z.strictObject({ id, station: z.string().regex(/^[A-Z]{3}$/), terminalId: id, label, kind: z.enum(["gate", "lobby"]), alias: z.string().regex(/^[A-Z0-9]{5}$/) });
export const servicePositionSchema = fixedPositionInputSchema.omit({ operationId: true }).extend({ id, tenantId: id, code: z.string().regex(/^[A-Z]{3}T[A-Z0-9]{2}[A-Z0-9]{5}P(?:0[1-9]|[1-9][0-9])$/), lifecycle, revision });
export const clientProfileSchema = z.strictObject({ id, tenantId: id, kind: z.enum(["fixed", "portable"]), code: z.string().length(14).regex(/^[A-Z0-9]+$/), friendlyLabel: label.optional(), servicePositionId: id.optional(), stations, lifecycle, revision });
export const clientAssociationSchema = z.strictObject({ associationId: id, workspaceId: id, revision, profile: clientProfileSchema, position: servicePositionSchema.nullable(), station: z.string().regex(/^[A-Z]{3}$/), captureReference: id, browserReferenceId: id.optional(), bindingRevision: z.number().int().nonnegative().optional() });
export const browserNamingReferenceSchema = z.strictObject({ browserReferenceId: id, bindingRevision: z.number().int().nonnegative(), associationId: id.nullable(), revision: revision.nullable() });
export const namingRegistrySchema = z.strictObject({ contractVersion: z.literal(1), airports: z.array(namingAirportSchema), terminals: z.array(terminalMappingSchema), locations: z.array(locationMappingSchema), positions: z.array(servicePositionSchema), profiles: z.array(clientProfileSchema), canAdmin: z.boolean(), canRegister: z.boolean() });
export const forgottenAssociationSchema = z.strictObject({ forgottenAssociationId: id.nullable() });
export const namingMutationReceiptSchema = z.discriminatedUnion("action", [
  z.strictObject({ ...mutation, action: z.literal("position.create"), value: servicePositionSchema }),
  z.strictObject({ ...mutation, action: z.literal("position.retire"), value: servicePositionSchema }),
  z.strictObject({ ...mutation, action: z.literal("profile.create.fixed"), value: clientProfileSchema.extend({ kind: z.literal("fixed") }) }),
  z.strictObject({ ...mutation, action: z.literal("profile.create.portable"), value: clientProfileSchema.extend({ kind: z.literal("portable") }) }),
  z.strictObject({ ...mutation, action: z.literal("profile.update"), value: clientProfileSchema }),
  z.strictObject({ ...mutation, action: z.literal("profile.retire"), value: clientProfileSchema }),
  z.strictObject({ ...mutation, action: z.literal("association.save"), value: clientAssociationSchema }),
  z.strictObject({ ...mutation, action: z.literal("association.forget"), value: forgottenAssociationSchema }),
]);
export const currentNamingSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("unnamed"), reference: browserNamingReferenceSchema, association: z.null() }),
  z.strictObject({ state: z.literal("named"), reference: browserNamingReferenceSchema, association: clientAssociationSchema }),
  z.strictObject({ state: z.literal("unavailable"), reference: browserNamingReferenceSchema, association: z.null() }),
]);
export type CurrentNaming = z.infer<typeof currentNamingSchema>;
export const namingRequestSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("position.create"), input: fixedPositionInputSchema }),
  z.strictObject({ action: z.literal("position.retire"), targetId: id, input: namingRetireInputSchema }),
  z.strictObject({ action: z.literal("profile.create.fixed"), input: profileInputSchema.extend({ kind: z.literal("fixed") }) }),
  z.strictObject({ action: z.literal("profile.create.portable"), input: profileInputSchema.extend({ kind: z.literal("portable") }) }),
  z.strictObject({ action: z.literal("profile.update"), targetId: id, input: profileUpdateInputSchema }),
  z.strictObject({ action: z.literal("profile.retire"), targetId: id, input: namingRetireInputSchema }),
  z.strictObject({ action: z.literal("association.save"), input: associationInputSchema }),
  z.strictObject({ action: z.literal("association.forget"), input: forgetAssociationInputSchema }),
]);
export type NamingRequest = z.infer<typeof namingRequestSchema>;
const rejection = { operationId: z.string().uuid(), effect: z.literal("none") };
/** Emitted only after a proved rollback; transport errors are never absence. */
export const namingRejectionSchema = z.discriminatedUnion("action", [
  namingRequestSchema.options[0].extend(rejection),
  namingRequestSchema.options[1].extend(rejection),
  namingRequestSchema.options[2].extend(rejection),
  namingRequestSchema.options[3].extend(rejection),
  namingRequestSchema.options[4].extend(rejection),
  namingRequestSchema.options[5].extend(rejection),
  namingRequestSchema.options[6].extend(rejection),
  namingRequestSchema.options[7].extend(rejection),
]).refine(value => value.operationId === value.input.operationId, "Rejection must name its exact input operation.");
export type NamingRejection = z.infer<typeof namingRejectionSchema>;
const originalIdentity = { operationId: z.string().uuid(), actorId: id, tenantId: id, workspaceId: id };
export const originalNamingResultSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("absent"), ...originalIdentity }),
  z.strictObject({ state: z.literal("committed"), ...originalIdentity, request: namingRequestSchema, browserReferenceId: id.nullable(), receipt: namingMutationReceiptSchema }),
]);
export type OriginalNamingResult = z.infer<typeof originalNamingResultSchema>;
export const retainedNamingSummarySchema = z.strictObject({ kind: z.literal("naming-request"), realm: z.enum(["named", "demo"]), actorId: id, tenantId: id, workspaceId: id,
  credentialDigest: z.string().regex(/^[0-9a-f]{64}$/), request: namingRequestSchema, browserReferenceId: id.nullable(),
  state: z.enum(["uncertain", "terminal"]), outcome: z.strictObject({ status: z.enum(["committed", "rejected"]) }).optional(),
}).refine(value => (value.state === "terminal") === !!value.outcome, "Only terminal originals retain a bounded outcome.");
export type RetainedNamingSummary = z.infer<typeof retainedNamingSummarySchema>;
