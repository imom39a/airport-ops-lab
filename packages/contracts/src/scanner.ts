import { z } from "zod";
import { clientAttributionSchema } from "./operational-attribution.ts";
import { flightSchema, receiptSchema } from "./index.ts";
import { LAB_BCBP_PROFILE, LTM_BCBP_PROFILE, parseLabBcbp } from "./boarding-pass.ts";

const uuid = z.uuid();
const id = z.string().min(1).max(200);
const instant = z.iso.datetime({ offset: true });
const revision = z.number().int().positive();
const opaqueReference = z.string().regex(/^[A-F0-9]{32}$/);
export const scannerErrorSchema = z.strictObject({ code: id, message: z.string().min(1).max(4096) });
// Parsing follows durable admission. Keep malformed data recordable and never
// trim it here. The profile codec separately enforces printable ASCII/layout.
export const scannerRawPayloadSchema = z.string().max(4096).refine(value => new TextEncoder().encode(value).length <= 4096, "Payload exceeds 4096 bytes.");
export const scannerScanFrameSchema = z.strictObject({
  type: z.literal("scan"), scanId: uuid, armId: uuid, rawPayload: scannerRawPayloadSchema,
});
export type ScannerScanFrame = z.infer<typeof scannerScanFrameSchema>;

export const scannerGateEnrollmentSchema = z.strictObject({ workstationId: id, gateInstanceId: uuid });
export const scannerGateEnrollmentReplySchema = z.strictObject({ gateContextId: uuid, gateToken: z.string().min(1).max(256), workstationId: id, readerId: id });
export const scannerPairingInputSchema = z.strictObject({ gateContextId: uuid, flightLegId: id, replace: z.boolean() });
export const scannerArmSchema = z.strictObject({ gateContextId: uuid, pairingId: uuid, armVersion: z.number().int().nonnegative() });
export const scannerPauseSchema = z.strictObject({ gateContextId: uuid });
export const scannerCloseSchema = scannerPauseSchema;
export const scannerCloseReplySchema = z.strictObject({ status: z.literal("closed") });

// Lazy schemas reuse established flight/receipt contracts without evaluating
// their index exports during the scanner module's initialization.
export const scannerPairingSchema = z.strictObject({
  id: uuid, gateContextId: uuid, runId: id, tenantId: id, workspaceId: id,
  actorId: id, workstationId: id, readerId: id, readerBindingRevision: revision,
  flightLegId: id, flight: z.lazy(() => flightSchema),
  status: z.enum(["active", "revoked"]), createdAt: instant,
}).superRefine((value, ctx) => {
  if (value.flight.id !== value.flightLegId) ctx.addIssue({ code: "custom", path: ["flightLegId"], message: "Pairing must retain its dated flight identity." });
});
export type ScannerPairing = z.infer<typeof scannerPairingSchema>;
export const scannerPairingReplySchema = z.strictObject({ pairing: scannerPairingSchema, emulatorToken: z.string().min(1).max(256) });

export const scannerStateSchema = z.strictObject({
  gateContextId: uuid, pairing: scannerPairingSchema.nullable(), armVersion: z.number().int().nonnegative(),
  gateOnline: z.boolean(), emulatorOnline: z.boolean(), armed: z.boolean(),
  armId: uuid.nullable(), canScan: z.boolean(), unresolvedScanId: uuid.nullable(),
  reason: z.string().max(4096).nullable(),
}).superRefine((value, ctx) => {
  if (value.armed !== (value.armId !== null)) ctx.addIssue({ code: "custom", path: ["armed"], message: "Arming must identify its original admission generation." });
  if (value.pairing && value.pairing.gateContextId !== value.gateContextId) ctx.addIssue({ code: "custom", path: ["pairing"], message: "Pairing belongs to another Gate context." });
  if (value.canScan && (!value.gateOnline || !value.emulatorOnline || !value.armed || value.pairing?.status !== "active" || value.unresolvedScanId !== null)) ctx.addIssue({ code: "custom", path: ["canScan"], message: "New scans require online armed pairing without an unresolved presentation." });
});
export type ScannerState = z.infer<typeof scannerStateSchema>;

export const scannerBarcodeSchema = z.strictObject({ symbology: z.literal("PDF417"), mediaType: z.literal("image/png"), dataUrl: z.string().max(1_000_000).regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/) });
export const issuedPassSchema = z.strictObject({
  issuedReference: opaqueReference, profile: z.enum([LAB_BCBP_PROFILE, LTM_BCBP_PROFILE]),
  runId: id, passengerLegId: id, documentId: id, documentRevision: revision,
  passenger: z.strictObject({ id, givenName: id, familyName: id }),
  reservationLocator: id, flight: z.lazy(() => flightSchema), seat: id,
  issuedAt: instant, rawPayload: scannerRawPayloadSchema,
  barcode: scannerBarcodeSchema.optional(),
}).superRefine((value, ctx) => {
  try {
    const decoded = parseLabBcbp(value.rawPayload);
    if (value.profile === LTM_BCBP_PROFILE && (decoded.operatingCarrierDesignator.trimEnd() !== value.flight.operatingCarrier || decoded.reservationLocator.trimEnd() !== value.reservationLocator)) ctx.addIssue({ code: "custom", path: ["flight"], message: "LTM issuance facts must agree with its encoded explicit carrier and PNR." });
    if (decoded.profile !== value.profile) ctx.addIssue({ code: "custom", path: ["profile"], message: "Issuance must retain the encoded original profile." });
    if (decoded.issuanceReference !== value.issuedReference) ctx.addIssue({ code: "custom", path: ["issuedReference"], message: "Issuance view must retain the reference encoded in its exact payload." });
  } catch {
    ctx.addIssue({ code: "custom", path: ["rawPayload"], message: "Issued pass must contain the declared lab profile." });
  }
});
export type IssuedPass = z.infer<typeof issuedPassSchema>;

export const scannerRosterPassengerSchema = z.strictObject({
  passengerLegId: id, passengerName: id, seat: id.nullable(), accepted: z.boolean(),
  boarded: z.boolean(), holdReason: z.string().max(4096).nullable(),
  currentIssuedReference: opaqueReference.nullable(),
});
export const scannerRosterSchema = z.strictObject({ pairing: scannerPairingSchema, passengers: z.array(scannerRosterPassengerSchema).max(10_000) });
export type ScannerRoster = z.infer<typeof scannerRosterSchema>;

export const scannerAttemptSchema = z.strictObject({
  scanId: uuid, pairingId: uuid, armId: uuid, runId: id, tenantId: id,
  workspaceId: id, actorId: id, workstationId: id, readerId: id, flightLegId: id,
  readerBindingRevision: revision, rawPayload: scannerRawPayloadSchema,
  clientAttribution: clientAttributionSchema.optional(),
  admittedAt: instant, status: z.enum(["received", "validating", "boarded", "rejected", "outcome-unknown"]),
  issuedPass: issuedPassSchema.nullable(), operationId: uuid.nullable(),
  receipt: z.lazy(() => receiptSchema).nullable(), error: scannerErrorSchema.nullable(),
}).superRefine((value, ctx) => {
  if (value.issuedPass && value.issuedPass.runId !== value.runId) ctx.addIssue({ code: "custom", path: ["issuedPass"], message: "Presented issuance belongs to another original run." });
  if (value.receipt && (value.receipt.operationId !== value.operationId || value.receipt.runId !== value.runId || value.receipt.command !== "boardPassenger")) ctx.addIssue({ code: "custom", path: ["receipt"], message: "Receipt must identify this scan's original boarding operation and run." });
  if (value.status === "boarded" && (!value.receipt || value.receipt.outcome.status !== "committed" || !value.issuedPass || value.issuedPass.rawPayload !== value.rawPayload || value.issuedPass.flight.id !== value.flightLegId || value.error !== null)) ctx.addIssue({ code: "custom", path: ["status"], message: "Boarded requires the original committed operation receipt, exact payload and dated issuance." });
  if (value.status === "rejected" && value.error === null) ctx.addIssue({ code: "custom", path: ["error"], message: "Definite rejection must retain its reason." });
});
export type ScannerAttempt = z.infer<typeof scannerAttemptSchema>;

export const scannerRecoverySchema = z.strictObject({ pairingId: uuid, scanId: uuid, armId: uuid, rawPayload: scannerRawPayloadSchema });
export const scannerRecoveryReplySchema = z.discriminatedUnion("admission", [
  z.strictObject({ admission: z.literal("admitted"), scan: scannerAttemptSchema }),
  z.strictObject({ admission: z.literal("not-received"), scanId: uuid, fenced: z.literal(true) }),
]);
export type ScannerRecoveryReply = z.infer<typeof scannerRecoveryReplySchema>;
export const scannerHistorySchema = z.strictObject({ current: z.array(scannerAttemptSchema).max(10_000), previousPairings: z.array(scannerAttemptSchema).max(10_000) });
export type ScannerHistory = z.infer<typeof scannerHistorySchema>;

export const scannerFaultSchema = z.strictObject({ fault: z.enum(["wrong-flight", "outdated-pass", "malformed-payload", "lost-reply"]), passengerLegId: id.optional() });
export const scannerFaultReplySchema = z.union([
  z.strictObject({ fault: z.enum(["wrong-flight", "outdated-pass", "malformed-payload"]), issuedPass: issuedPassSchema.nullable(), rawPayload: scannerRawPayloadSchema }),
  z.strictObject({ fault: z.literal("lost-reply"), armed: z.literal(true) }),
]);
export type ScannerFaultReply = z.infer<typeof scannerFaultReplySchema>;

export const scannerServerFrameSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("state"), state: scannerStateSchema }),
  z.strictObject({ type: z.literal("scan"), scan: scannerAttemptSchema }),
  z.strictObject({ type: z.literal("error"), scanId: uuid.optional(), error: scannerErrorSchema }),
  z.strictObject({ type: z.literal("roster-changed") }),
]);
export type ScannerServerFrame = z.infer<typeof scannerServerFrameSchema>;
