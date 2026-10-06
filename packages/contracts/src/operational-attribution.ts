import { z } from "zod";

const id = z.string().min(1).max(200);
/** Public historical evidence. Captured references and cookies never belong here. */
export const clientAttributionSchema = z.strictObject({
  tenantId: id, profileId: id, kind: z.enum(["fixed", "portable"]), code: z.string().regex(/^[A-Z0-9]{14}$/),
  friendlyLabel: z.string().min(1).max(200).optional(), servicePositionId: id.optional(),
  associationId: id, associationRevision: z.number().int().positive(), station: z.string().regex(/^[A-Z]{3}$/),
  terminalId: id.optional(), terminalLabel: id.optional(), locationId: id.optional(), locationLabel: id.optional(),
});
export type ClientAttribution = z.infer<typeof clientAttributionSchema>;
export const clientDestinationSchema = z.strictObject({
  itemId: id.optional(), passengerLegId: id.optional(), connectionId: id, namespace: id,
  externalId: id, operatingLegId: id.optional(), operatingSubjectId: id.optional(), airline: id, station: id,
  mappingVersion: z.number().int().nonnegative(), policyVersion: z.number().int().nonnegative(), schemaRevision: z.number().int().nonnegative().optional(),
});
export type ClientDestination = z.infer<typeof clientDestinationSchema>;
export const operationClientAttributionSchema = z.strictObject({
  contractVersion: z.literal(1), operationId: id, tenantId: id, workspaceId: id, actorId: id,
  runId: id.optional(), workstationId: id.optional(), clientAttribution: clientAttributionSchema.nullable(),
  destinations: z.array(clientDestinationSchema).max(100).optional(),
});
export type OperationClientAttribution = z.infer<typeof operationClientAttributionSchema>;
