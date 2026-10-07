import { z } from "zod";
const key = z.string().min(1).max(160);
/** Availability of upstream metadata; required legacy slots can hold platform bookkeeping. */
export const sourceMetadataSchema = z.strictObject({
  revision: z.enum(["provided", "unavailable"]),
  observedAt: z.enum(["provided", "unavailable"]),
  checkpoint: z.enum(["provided", "unavailable"]),
  ordering: z.enum(["per-entity", "none"]),
  publicationId: key.optional(),
});
export type SourceMetadata = z.infer<typeof sourceMetadataSchema>;
export const sourceRecordSchema = z.strictObject({
  externalId: key,
  kind: z.enum([
    "flightLeg",
    "passengerLeg",
    "reservation",
    "entitlement",
    "bag",
    "document",
    "codeshare",
    "itinerarySegment",
    "acceptance",
    "seat",
    "output",
    "loading",
    "boarding",
    "closeout",
    "passenger",
    "reservationMembership",
  ]),
  airline: key,
  station: key,
  revision: z.number().int().positive(),
  observedAt: z.iso.datetime(),
  sourceMetadata: sourceMetadataSchema.optional(),
  data: z.record(z.string(), z.unknown()),
  attributes: z.record(z.string().min(1).max(160), z.union([z.string().max(4096), z.number().finite(), z.boolean(), z.null()])).refine((value) => Object.keys(value).length <= 200, "At most 200 optional source attributes.").optional(),
  deleted: z.boolean().optional(),
});
export type SourceRecord = z.infer<typeof sourceRecordSchema>;
export type SourceKind = SourceRecord["kind"];
const date = z.iso.date();
const instant = z.iso.datetime();
const optionalKey = key.optional();
const count = z.number().int().nonnegative().optional();
const flightData = z.strictObject({
  operatingCarrier: optionalKey, operatingFlightNumber: optionalKey,
  flightNumber: optionalKey, displayFlight: optionalKey,
  originDate: date.optional(), departureLocalDate: date.optional(),
  departureStation: optionalKey, arrivalStation: optionalKey,
  // Controlled mappings declare gate/off-block and gate/in-block times here.
  // Runway observations use independently named fields below.
  scheduledDeparture: instant.optional(), scheduledArrival: instant.optional(),
  estimatedDeparture: instant.optional(), estimatedArrival: instant.optional(),
  actualDeparture: instant.optional(), actualArrival: instant.optional(),
  actualTakeoff: instant.optional(), actualLanding: instant.optional(),
  arrivalGate: z.string().min(1).max(12).optional(),
  arrivalStand: z.string().min(1).max(12).optional(),
  movementStatus: z.enum(["scheduled", "canceled", "diverted"]).optional(),
  actualArrivalStation: optionalKey,
  gate: z.string().min(1).max(12).optional(), aircraftId: optionalKey, layoutId: optionalKey,
  bookedCount: count, acceptedCount: count, boardedCount: count,
});
/** Explicit source facts. Missing fields remain absent; no servicing status is inferred. */
export const sourceDataSchemas = {
  passenger: z.strictObject({ givenName: z.string().max(160).optional(), familyName: z.string().max(160).optional(), passengerType: z.enum(["adult", "child", "infant", "unknown"]).optional() }),
  reservationMembership: z.strictObject({ passengerId: key, reservationId: key, status: z.enum(["active", "removed", "unknown"]).optional() }),
  flightLeg: flightData,
  codeshare: z.strictObject({ operatingLegId: key, marketingCarrier: key, marketingFlightNumber: key }),
  itinerarySegment: z.strictObject({ reservationId: key, operatingLegId: key, marketedFlightId: optionalKey, passengerId: optionalKey }),
  reservation: z.strictObject({ reservationSystem: key, locator: key, passengerIds: z.array(key).max(100).optional(), itinerarySegmentIds: z.array(key).max(100).optional() }),
  entitlement: z.strictObject({ passengerId: key, itinerarySegmentId: key, type: z.enum(["ticket-coupon", "ticketless"]), status: z.enum(["valid", "invalid", "unknown"]).optional(), ticketNumber: optionalKey, couponNumber: optionalKey }).superRefine((value, context) => {
    if (value.type === "ticketless" && (value.ticketNumber !== undefined || value.couponNumber !== undefined)) context.addIssue({ code: "custom", path: ["type"], message: "Ticketless entitlement cannot supply fabricated ticket coupon fields." });
  }),
  passengerLeg: z.strictObject({ passengerId: key, operatingLegId: key, reservationId: optionalKey, itinerarySegmentId: optionalKey, entitlementId: optionalKey }),
  acceptance: z.strictObject({ passengerLegId: key, status: z.enum(["accepted", "not-accepted", "unknown"]), acceptedAt: instant.optional() }),
  seat: z.strictObject({ operatingLegId: key, passengerLegId: optionalKey, label: key, status: z.enum(["assigned", "available", "blocked", "unknown"]).optional() }),
  document: z.strictObject({ passengerLegId: key, documentType: key, status: z.enum(["issued", "void", "unknown"]), issuedAt: instant.optional() }),
  output: z.strictObject({ documentId: key, status: z.enum(["queued", "submitted", "acknowledged", "failed", "unknown"]), deviceId: optionalKey, acknowledgedAt: instant.optional() }),
  bag: z.strictObject({ passengerLegId: key, tag: optionalKey, acceptanceStatus: z.enum(["accepted", "not-accepted", "unknown"]), acceptedAt: instant.optional() }),
  loading: z.strictObject({ bagId: key, operatingLegId: key, status: z.enum(["loaded", "not-loaded", "unknown"]), observedAt: instant.optional() }),
  boarding: z.strictObject({ passengerLegId: key, status: z.enum(["boarded", "not-boarded", "unknown"]), boardedAt: instant.optional() }),
  closeout: z.strictObject({ operatingLegId: key, status: z.enum(["open", "closed", "unknown"]), closedAt: instant.optional() }),
} as const;
export type NormalizedSourceData<K extends SourceKind> = z.infer<(typeof sourceDataSchemas)[K]>;
export type NormalizedSourceRecord = { [K in SourceKind]: Omit<SourceRecord, "kind" | "data"> & { kind: K; data: NormalizedSourceData<K> } }[SourceKind];
export const providerSnapshotSchema = z.strictObject({
  epoch: key,
  cursor: z.number().int().nonnegative(),
  complete: z.boolean(),
  records: z.array(sourceRecordSchema).max(10000),
});
export const providerChangesSchema = z.strictObject({
  epoch: key,
  cursor: z.number().int().nonnegative(),
  changes: z
    .array(
      z.strictObject({
        sequence: z.number().int().positive(),
        record: sourceRecordSchema,
      }),
    )
    .max(10000),
});
export const connectedCommandSchema = z.strictObject({
  operationId: z.uuid(),
  command: z.literal("setGate"),
  recordId: key,
  generation: z.number().int().nonnegative(),
  expectedRevision: z.number().int().positive(),
  payload: z.strictObject({ gate: z.string().regex(/^[A-Z0-9 -]{1,12}$/) }),
});
export type ConnectedCommand = z.infer<typeof connectedCommandSchema>;
export type ExternalOperationStatus =
  | "localaccepted"
  | "dispatched"
  | "externallyaccepted"
  | "confirmed"
  | "rejected"
  | "unknown";
export interface ConnectedRecord {
  id: string;
  externalId: string;
  kind: SourceRecord["kind"];
  airline: string;
  station: string;
  data: Record<string, unknown>;
  relationships?: Record<string, { id: string; kind: SourceKind | "passenger"; externalId: string; namespace?: string }>;
  operatingSubject?: { id: string; operatingCarrier: string; operatingFlightNumber: string; originDate: string; departureStation: string };
  provenance: {
    connectionId: string;
    namespace: string;
    configurationVersion: number;
    mappingVersion: number;
    sourceRevision: number;
    sourceEpoch?: string;
    sourceObservedAt: string;
    sourceMetadata?: SourceMetadata;
    ingestedAt: string;
  };
}
export interface ConnectedReceipt {
  operationId: string;
  command: "setGate";
  recordId: string;
  status: ExternalOperationStatus;
  connectionId: string;
  configurationVersion: number;
  generation: number;
  code?: string;
  message?: string;
  result?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export const connectionNamespaceSchema = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{1,80}$/);
export const connectionPauseSchema = z.strictObject({
  ingestionPaused: z.boolean().optional(),
  dispatchPaused: z.boolean().optional(),
});

/** Canonical connected-record wire projection. Provider attributes retain genuine unknown metadata. */
export const connectedRecordSchema = z.object({
  id:z.string().min(1),externalId:z.string().min(1),kind:sourceRecordSchema.shape.kind,
  airline:z.string(),station:z.string(),data:z.record(z.string(),z.unknown()),
  relationships:z.record(z.string(),z.object({id:z.string(),kind:sourceRecordSchema.shape.kind,externalId:z.string(),namespace:z.string().optional()})).optional(),
  operatingSubject:z.object({id:z.string(),operatingCarrier:z.string(),operatingFlightNumber:z.string(),originDate:z.string(),departureStation:z.string()}).optional(),
  provenance:z.object({connectionId:z.string(),namespace:z.string(),configurationVersion:z.number().int(),mappingVersion:z.number().int(),sourceRevision:z.number().int(),sourceEpoch:z.string().optional(),sourceObservedAt:z.string(),sourceMetadata:sourceMetadataSchema.optional(),ingestedAt:z.string()}),
});
