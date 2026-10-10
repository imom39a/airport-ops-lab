import { z } from "zod";
import { partyRequestSchema, partyReceiptSchema, partyGroupSchema } from "./customer-schema.js";
import { operationClientAttributionSchema } from "./operational-attribution.js";
import { sourceInstallationSchema } from "./sources.js";

const id = z.string().min(1).max(200);
const owner = { realm: z.enum(["named", "demo"]), actorId: id, tenantId: id, workspaceId: id };
export const partyActionContextSchema = z.strictObject({ installation: sourceInstallationSchema, sourceGeneration: z.number().int().nonnegative(), permissionRevision: z.number().int().nonnegative(),
  owners: z.array(z.strictObject({ action: z.enum(["checkIn", "board"]), connectionId: id })).max(20),
});
export type PartyActionContext = z.infer<typeof partyActionContextSchema>;
/** Exact intent and a current receipt. Credentials never belong in public recovery. */
export const partyOriginalResultSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("absent"), ...owner, operationId: z.uuid() }),
  z.strictObject({ state: z.literal("retained"), ...owner, request: partyRequestSchema, receipt: partyReceiptSchema, clientAttribution: operationClientAttributionSchema.nullable() }),
]).superRefine((result, context) => {
  if (result.state === "absent") return;
  const { request, receipt, clientAttribution } = result;
  if (request.operationId !== receipt.operationId || request.action !== receipt.action || request.items.length !== receipt.items.length
    || request.items.some(item => !receipt.items.some(value => value.itemId === item.itemId && value.passengerLegId === item.passengerLegId))
    || clientAttribution && (clientAttribution.operationId !== request.operationId || clientAttribution.actorId !== result.actorId || clientAttribution.tenantId !== result.tenantId || clientAttribution.workspaceId !== result.workspaceId))
    context.addIssue({ code: "custom", message: "The party evidence does not match its exact original owner and membership." });
});
export const retainedPartySummarySchema = z.strictObject({
  kind: z.literal("party-request"), ...owner, installationId: id, namespace: id,
  request: partyRequestSchema, naming: z.strictObject({ associationId: id, captureReference: id }).nullable(),
  groups: z.array(partyGroupSchema).max(20).optional(),
  state: z.enum(["uncertain", "pending", "terminal"]), outcome: z.enum(["pending", "confirmed", "rejected", "mixed"]).optional(),
}).superRefine((record, context) => {
  if (record.state === "terminal" && !["confirmed", "rejected", "mixed"].includes(record.outcome ?? "") || record.state === "pending" && record.outcome !== "pending") context.addIssue({ code: "custom", message: "Retained party interpretation must preserve unresolved membership." });
});
export type PartyOriginalResult = z.infer<typeof partyOriginalResultSchema>;
export type RetainedPartySummary = z.infer<typeof retainedPartySummarySchema>;
