import type { WorkspaceContext } from "./platform.js";
import { z } from "zod";

export type ProductWorkspaceModuleId = "station-board";
export type ProductGlobalModuleId = "workspace-admin";
export type ProductModuleId = ProductWorkspaceModuleId | ProductGlobalModuleId;
export type ModuleStatus = "ready" | "denied" | "unavailable" | "withdrawn";
export interface ProductModuleDecision<Id extends ProductModuleId = ProductModuleId> {
  id: Id;
  available: boolean;
  authorized: boolean;
  rollout: boolean;
  status: ModuleStatus;
  revision: string;
}
export interface ProductWorkspace extends WorkspaceContext {
  visibilityVersion: number;
  modules: ProductModuleDecision<ProductWorkspaceModuleId>[];
}
export interface ProductBootstrap {
  contractVersion: 1;
  identity: { userId: string; actorId: string; name: string; username: string };
  csrfToken: string;
  expiresAt: string;
  tenants: { id: string; name: string; role: "tenant-admin" | "member" | "visitor" }[];
  workspaces: ProductWorkspace[];
  globalModules: ProductModuleDecision<ProductGlobalModuleId>[];
  revision: string;
}
export interface ProductModuleAdmission {
  contractVersion: 1;
  workspace: ProductWorkspace;
  module: ProductModuleDecision<ProductWorkspaceModuleId>;
  revision: string;
}
export interface ProductGlobalModuleAdmission {
  contractVersion: 1;
  scope: "global";
  module: ProductModuleDecision<ProductGlobalModuleId>;
  revision: string;
}
const id = z.string().min(1).max(160);
const decision = { available: z.boolean(), authorized: z.boolean(), rollout: z.boolean(), status: z.enum(["ready", "denied", "unavailable", "withdrawn"]), revision: id };
export const productModuleDecisionSchema = z.object({ id: z.literal("station-board"), ...decision });
export const productGlobalModuleDecisionSchema = z.object({ id: z.literal("workspace-admin"), ...decision });
export const productWorkspaceSchema = z.object({
  id, tenantId: id, name: z.string().min(1).max(120), mode: z.enum(["demo", "training", "connected"]), role: z.enum(["observer", "airport-agent", "facilitator", "administrator"]),
  airlines: z.array(z.string()).max(50), stations: z.array(z.string()).max(50), sourceGeneration: z.number(), capabilities: z.array(z.string()).optional(), visibilityVersion: z.number(), modules: z.array(productModuleDecisionSchema),
});
export const productBootstrapSchema = z.object({
  contractVersion: z.literal(1), identity: z.object({ userId: id, actorId: id, name: z.string(), username: z.string() }), csrfToken: id, expiresAt: z.iso.datetime(),
  tenants: z.array(z.object({ id, name: z.string(), role: z.enum(["tenant-admin", "member"]) })), workspaces: z.array(productWorkspaceSchema), globalModules: z.array(productGlobalModuleDecisionSchema), revision: id,
});
export const productModuleAdmissionSchema = z.object({ contractVersion: z.literal(1), workspace: productWorkspaceSchema, module: productModuleDecisionSchema, revision: id });
export const productGlobalModuleAdmissionSchema = z.object({ contractVersion: z.literal(1), scope: z.literal("global"), module: productGlobalModuleDecisionSchema, revision: id });

export const productAdministrationContextSchema = z.object({
  operator: z.boolean(), deploymentMode: z.enum(["shared", "dedicated"]),
  tenants: z.array(z.object({ id, name: z.string().min(1).max(120), role: z.enum(["tenant-admin", "member"]) })),
  workspaces: z.array(productWorkspaceSchema.omit({ modules: true, visibilityVersion: true })),
});
export type ProductAdministrationContext = z.infer<typeof productAdministrationContextSchema>;
export const productTenantCreatedSchema = z.object({ id, name: z.string().min(1).max(120) });
export type ProductTenantCreated = z.infer<typeof productTenantCreatedSchema>;
export const productTenantAuditSchema = z.object({ entries: z.array(z.object({
  workspaceId: id.nullable(), actorId: id, action: z.string().min(1).max(160), subject: z.string().max(4096), created: z.number().int().nonnegative(),
})).max(100) });
export type ProductTenantAudit = z.infer<typeof productTenantAuditSchema>;
export const productOperatorAuditSchema = z.object({ entries: z.array(z.object({
  action: z.enum(["operator.assigned", "operator.revoked"]), subjectActorId: id, source: z.literal("offline"), created: z.number().int().nonnegative(),
})).max(100) });
