import { z } from "zod";
import { rollingTimetableSchema } from "./generation.js";
const identity = z.string().min(1);
const count = z.number().int().nonnegative();
export const environmentHealthSchema = z.strictObject({
  environmentId: identity, workspaceId: identity, runId: identity, bindingGeneration: z.number().int().positive(),
  cursor: z.strictObject({runId:identity,sequence:count}),
  clock: z.strictObject({basis:z.literal("committed-simulation"),referenceTime:z.iso.datetime(),simulationTime:z.iso.datetime(),observedWallTime:z.iso.datetime(),simulationMinusWallMs:z.number().int(),desiredState:z.enum(["running","paused"]),effectiveState:z.enum(["running","paused"]),speed:z.union([z.literal(1),z.literal(4),z.literal(8),z.literal(16)]),reason:z.string().nullable()}),
  maintenance:z.strictObject({active:z.boolean(),restoreId:identity.nullable(),verificationId:identity.nullable()}),
  generation:z.discriminatedUnion("availability",[z.strictObject({availability:z.literal("unavailable"),reason:z.enum(["rolling-generation-not-implemented","rolling-generation-not-configured"]),lastSuccess:z.null(),cursor:z.null(),continuousHorizonUntil:z.null()}),z.strictObject({availability:z.literal("available"),reason:z.string().nullable(),lastSuccess:z.iso.datetime().nullable(),cursor:count,continuousHorizonUntil:z.iso.datetime().nullable(),status:z.enum(["initializing","ready","degraded"]),policy:rollingTimetableSchema,manifest:z.strictObject({version:z.literal(1),profile:z.literal("ltm-domestic-adults-v1"),generator:z.literal("ltm-rolling-v1"),timeInterpretation:z.literal("unambiguous-origin-local-slots"),horizonElapsedHours:z.literal(48),legsPerLocalDay:z.literal(12)}).nullable()})]),
  observedFlights:z.strictObject({latestDeparture:z.iso.datetime().nullable(),futureLegs:count}),
  work:z.strictObject({pending:count,due:count,blocked:count,rejected:count}),scheduler:z.strictObject({faulted:z.boolean()}),
});
export type EnvironmentHealth = z.infer<typeof environmentHealthSchema>;
