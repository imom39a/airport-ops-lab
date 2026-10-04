import { z } from "zod";
const key = z.string().min(1).max(160);
export const sourceRecordSchema = z.strictObject({
  externalId: key,
  kind: z.enum([
    "flightLeg",
    "passengerLeg",
    "reservation",
    "entitlement",
    "bag",
    "document",
  ]),
  airline: key,
  station: key,
  revision: z.number().int().positive(),
  observedAt: z.iso.datetime(),
  data: z.record(z.string(), z.unknown()),
  deleted: z.boolean().optional(),
});
export type SourceRecord = z.infer<typeof sourceRecordSchema>;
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
  provenance: {
    connectionId: string;
    namespace: string;
    configurationVersion: number;
    mappingVersion: number;
    sourceRevision: number;
    sourceEpoch?: string;
    sourceObservedAt: string;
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
