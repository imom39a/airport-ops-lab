import { z } from "zod";
import { customerInstallationSchema, customerSyntheticScopeSchema, entityReferenceSchema, fieldValueSchema, localEditRequestSchema } from "../customer-schema.js";
import { syntheticHoldSchema } from "./native.js";

const id = z.string().min(1).max(160), revision = z.number().int().safe().positive();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const GATE_REMEDIES = ["resolveSyntheticHold", "assignAssistanceOwner"] as const;
export const GATE_EFFECTS = ["gate.resolveSyntheticHold", "gate.assignAssistanceOwner"] as const;
export const gateScopePayloadSchema = z.strictObject({
  tenantId: id, workspaceId: id, installation: customerInstallationSchema,
  synthetic: customerSyntheticScopeSchema, sourceGeneration: z.number().int().safe().nonnegative(),
  flightLeg: entityReferenceSchema.extend({ kind: z.literal("flightLeg") }),
  passengerLeg: entityReferenceSchema.extend({ kind: z.literal("passengerLeg") }),
  flightLegId: id, passengerLegId: id, originDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export type GateScopePayload = z.infer<typeof gateScopePayloadSchema>;
export const gateScopeSelectionSchema = z.strictObject({ workspaceId: id, runId: id, flightLegId: id, passengerLegId: id });
export const gateRecipeInputSchema = z.strictObject({
  requestedRemedies: z.array(z.enum(GATE_REMEDIES)).max(2).refine(values => new Set(values).size === values.length),
  assistanceOwnerActorId: id.optional(),
  acceptedBlockers: z.array(z.enum(GATE_REMEDIES)).max(2).optional(),
});
export type GateRecipeInput = z.infer<typeof gateRecipeInputSchema>;
export const gateConstraintsSchema = z.strictObject({
  constraintTypeId: z.literal("gate.effects"), constraintVersion: z.literal(1),
  payload: z.strictObject({ effects: z.array(z.enum(GATE_EFFECTS)).max(2).refine(values => new Set(values).size === values.length) }),
});
export const gateReviewPayloadSchema = z.strictObject({
  passengerLegRevision: revision, holdFingerprint: digest,
  procedureId: z.literal("gate.synthetic-review.v1"), procedureVersion: z.literal(1),
  decision: z.enum(["cleared", "not-cleared"]), note: z.string().trim().min(3).max(500),
  evidenceReferenceIds: z.array(id).min(1).max(8).refine(values => new Set(values).size === values.length),
});
export const gateHoldProposalInputSchema = z.strictObject({
  passengerLegId: id, flightLegId: id, passengerLegRevision: revision,
  capturedHold: syntheticHoldSchema, holdFingerprint: digest, reviewId: id,
  reason: z.string().trim().min(3).max(500),
  procedureId: z.literal("gate.synthetic-review.v1"), procedureVersion: z.literal(1),
});
const { operationId: _operationId, ...localProposalFields } = localEditRequestSchema.shape;
const localProposalSchema = z.strictObject(localProposalFields).refine(request =>
  localEditRequestSchema.safeParse({ ...request, operationId: "00000000-0000-4000-8000-000000000000" }).success,
"Use an exact valid local edit proposal.");
export const gateAssistanceProposalInputSchema = z.strictObject({ request: localProposalSchema, permissionRevision: z.number().int().safe().nonnegative() });
export const gateRemedyDispositionSchema = z.strictObject({
  remedy: z.enum(GATE_REMEDIES), decision: z.enum(["withdraw", "accept-handoff"]),
});
export const gateReviewRequestPayloadSchema = z.strictObject({
  passengerLegRevision: revision, holdFingerprint: digest,
  procedureId: z.literal("gate.synthetic-review.v1"), procedureVersion: z.literal(1),
  evidenceReferenceIds: z.array(id).min(1).max(8), hold: syntheticHoldSchema,
  displayName: z.string().min(1).max(160), displayFlight: id,
});
export const gateHoldProposalPresentationSchema = z.strictObject({
  displayName: z.string().min(1).max(160), displayFlight: id,
  before: syntheticHoldSchema, after: z.null(), passengerLegRevision: revision,
  reviewId: id, note: z.string().min(3).max(500), accepted: z.boolean(), boarded: z.boolean(),
});
export const gateAssistanceProposalPresentationSchema = z.strictObject({
  fieldId: id, before: fieldValueSchema, after: fieldValueSchema, targetLabel: z.string().max(160),
  schemaRevision: revision, definitionRevision: revision, contributionRevision: z.number().int().safe().nonnegative(),
  meaning: z.literal("Local coordination assignment. Physical assistance is not established."),
});
const assistanceFactsSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("unavailable"), reason: id }),
  z.strictObject({ state: z.literal("available"), fieldId: id, schemaRevision: revision,
    permissionRevision: z.number().int().safe().nonnegative(), definitionRevision: revision,
    contributionRevision: z.number().int().safe().nonnegative(), currentValue: fieldValueSchema,
    target: entityReferenceSchema.extend({ kind: z.literal("staffActor") }), targetLabel: z.string().max(160) }),
]);
export const gateExceptionFactsSchema = z.strictObject({
  passengerLegId: id, passengerLegRevision: revision, flightLegId: id, flightRevision: revision,
  displayName: z.string().min(1).max(160), displayFlight: id, originDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  departureStation: id, arrivalStation: id, gate: id, seat: id.nullable(), hold: syntheticHoldSchema.nullable(), holdFingerprint: digest,
  accepted: z.boolean(), boarded: z.boolean(), couponStatus: z.enum(["usable", "unusable", "unavailable"]),
  documentRevision: revision.nullable(), reservationId: id, evidenceReferenceIds: z.array(id).min(1).max(8),
  observedAt: z.iso.datetime(), simulationTime: z.iso.datetime(), assistance: assistanceFactsSchema,
});
export const gateNativeHandoffSchema = z.strictObject({
  workspaceId: id, runId: id, flightLegId: id, passengerLegId: id, reservationId: id,
  destination: z.enum(["passenger-desk", "gate"]), nextStep: z.enum(["check-in", "boarding"]), requiresNativeStaff: z.literal(true),
});
