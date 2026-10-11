import { z } from "zod";
const identity = z.string().min(1);
const count = z.number().int().nonnegative();
export const environmentHealthSchema = z.strictObject({
  environmentId: identity, workspaceId: identity, runId: identity, bindingGeneration: z.number().int().positive(),
  cursor: z.strictObject({runId:identity,sequence:count}),
  clock: z.strictObject({basis:z.literal("committed-simulation"),referenceTime:z.iso.datetime(),simulationTime:z.iso.datetime(),observedWallTime:z.iso.datetime(),simulationMinusWallMs:z.number().int(),desiredState:z.enum(["running","paused"]),effectiveState:z.enum(["running","paused"]),speed:z.union([z.literal(1),z.literal(4),z.literal(8),z.literal(16)]),reason:z.string().nullable()}),
  maintenance:z.strictObject({active:z.boolean(),restoreId:identity.nullable(),verificationId:identity.nullable()}),
  generation:z.strictObject({availability:z.literal("unavailable"),reason:z.literal("rolling-generation-not-implemented"),lastSuccess:z.null(),cursor:z.null(),continuousHorizonUntil:z.null()}),
  observedFlights:z.strictObject({latestDeparture:z.iso.datetime().nullable(),futureLegs:count}),
  work:z.strictObject({pending:count,due:count,blocked:count,rejected:count}),scheduler:z.strictObject({faulted:z.boolean()}),
});
export type EnvironmentHealth = z.infer<typeof environmentHealthSchema>;
