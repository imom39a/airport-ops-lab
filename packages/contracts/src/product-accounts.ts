import { z } from "zod";

export const productAccountInputSchema = z.strictObject({
  username: z.string().min(3).max(30).regex(/^[a-zA-Z0-9_.]+$/).transform(value => value.toLowerCase()),
  email: z.email().max(254).transform(value => value.toLowerCase()),
  name: z.string().trim().min(1).max(100), password: z.string().min(12).max(128),
});
export const productAccountActionSchema = z.enum(["reset", "disable", "enable", "revoke"]);
export type ProductAccountAction = z.infer<typeof productAccountActionSchema>;
export const productAccountLifecycleSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("reset"), expectedRevision: z.number().int().positive(), password: z.string().min(12).max(128) }),
  z.strictObject({ action: z.enum(["disable", "enable", "revoke"]), expectedRevision: z.number().int().positive() }),
]);
export const productAccountSchema = z.strictObject({
  actorId: z.string().min(1).max(160), username: z.string().min(3).max(30), name: z.string().min(1).max(100),
  email: z.email().max(254), enabled: z.boolean(), authorizationRevision: z.number().int().positive(),
});
export type ProductAccount = z.infer<typeof productAccountSchema>;
export const productAccountListSchema = z.strictObject({
  accounts: z.array(productAccountSchema).max(100), nextOffset: z.number().int().nonnegative().nullable(),
});
export type ProductAccountList = z.infer<typeof productAccountListSchema>;
export const productAccountQuerySchema = z.strictObject({
  q: z.string().max(100).default(""), offset: z.coerce.number().int().min(0).max(100000).default(0),
});
export const productAccountAuditSchema = z.strictObject({ entries: z.array(z.strictObject({
  actorId: z.string().min(1).max(160), subjectActorId: z.string().min(1).max(160),
  action: z.enum(["account.created", "account.reset", "account.disabled", "account.enabled", "account.revoked"]),
  source: z.enum(["live", "offline", "agent"]), created: z.number().int().nonnegative(),
})).max(100) });
export type ProductAccountAudit = z.infer<typeof productAccountAuditSchema>;
