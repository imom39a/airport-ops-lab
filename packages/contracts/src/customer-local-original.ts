import { z } from "zod";
import { customerSchemaContextSchema, localEditRequestSchema, localEditReceiptSchema } from "./customer-schema.ts";

const id = z.string().min(1).max(160);
/** The saved release interprets the receipt. Current server visibility owns delivery. */
export const originalLocalEditResultSchema = z.strictObject({ actorId: id, request: localEditRequestSchema, receipt: localEditReceiptSchema }).superRefine(({ request, receipt }, context) => {
  if (receipt.operationId !== request.operationId || receipt.schemaRevision !== request.schemaRevision || receipt.contributionRevision !== request.expectedContributionRevision + 1
    || JSON.stringify(receipt.entity) !== JSON.stringify(request.entity) || JSON.stringify(receipt.scope) !== JSON.stringify(request.scope)
    || JSON.stringify(receipt.changes) !== JSON.stringify(request.changes) || receipt.capture?.formId !== request.formId)
    context.addIssue({ code: "custom", message: "The local receipt does not match the immutable original edit." });
});
export type OriginalLocalEditResult = z.infer<typeof originalLocalEditResultSchema>;

/** Current schema scope and the existing server view identity retire protected observations. */
export const localOriginalContextSchema = z.strictObject({ context: customerSchemaContextSchema, viewId: z.string().regex(/^[a-f0-9]{64}$/) });
export type LocalOriginalContext = z.infer<typeof localOriginalContextSchema>;

/** Retain original intent and bounded interpretation, without cached protected observations. */
export const retainedLocalEditSummarySchema = z.strictObject({
  kind: z.literal("customer-local-edit"), realm: z.enum(["named", "demo"]), actorId: id, tenantId: id, workspaceId: id,
  sourceGeneration: z.number().int().nonnegative(), request: localEditRequestSchema,
  naming: z.strictObject({ associationId: id, captureReference: id }).nullable(),
  state: z.enum(["uncertain", "terminal"]), outcome: z.strictObject({ status: z.enum(["committed", "rejected"]) }).optional(),
}).superRefine((record, context) => {
  if (record.tenantId !== record.request.scope.tenantId || record.request.scope.workspaceId !== undefined && record.workspaceId !== record.request.scope.workspaceId
    || record.state === "terminal" && !record.outcome || record.state === "uncertain" && record.outcome)
    context.addIssue({ code: "custom", message: "The retained local edit does not match its original scope or interpretation." });
});
export type RetainedLocalEditSummary = z.infer<typeof retainedLocalEditSummarySchema>;
