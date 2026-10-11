import { z } from "zod";
export const restoreBindingSchema = z.strictObject({
  environmentId: z.string().min(1),
  bindingGeneration: z.number().int().positive(),
  runId: z.string().min(1)
});
export const restoreManifestSchema = z.strictObject({
  actorId: z.string().min(1),
  accountRevision: z.number().int().positive(),
  operatorVersion: z.number().int().positive(),
  bindings: z.array(restoreBindingSchema).min(1).max(10000)
});
