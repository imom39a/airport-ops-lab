import type { WorkspaceContext } from "./platform.js";
import { z } from "zod";

export const FULL_RUN_READ_CAPABILITIES = ["flight.read", "reservation.read", "entitlement.read", "passenger.read", "acceptance.read", "seat.read", "document.read", "output.read", "bag.read", "loading.read", "boarding.read", "closeout.read"] as const;
export type ProductWorkspaceModuleId = "station-board" | "home" | "passenger-desk" | "gate" | "sources" | "client-naming" | "customer-fields" | "lab" | "agent-work";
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
  /** Current display projection. Every server effect still checks domain authority. */
  namingAccess?: { canAdmin: boolean; canRegister: boolean; administrationStations: string[] };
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
export interface ProductInvitationAdmission {
  contractVersion: 1;
  purpose: "invitation-redemption";
  revision: string;
}
const id = z.string().min(1).max(160);
const decision = { available: z.boolean(), authorized: z.boolean(), rollout: z.boolean(), status: z.enum(["ready", "denied", "unavailable", "withdrawn"]), revision: id };
export const productModuleDecisionSchema = z.object({ id: z.enum(["station-board", "home", "passenger-desk", "gate", "sources", "client-naming", "customer-fields", "lab", "agent-work"]), ...decision });
export const productGlobalModuleDecisionSchema = z.object({ id: z.literal("workspace-admin"), ...decision });
export const productWorkspaceSchema = z.object({
  id, tenantId: id, name: z.string().min(1).max(120), mode: z.enum(["demo", "training", "connected"]), role: z.enum(["observer", "airport-agent", "facilitator", "administrator"]),
  airlines: z.array(z.string()).max(50), stations: z.array(z.string()).max(50), sourceGeneration: z.number(), capabilities: z.array(z.string()).optional(), visibilityVersion: z.number(), modules: z.array(productModuleDecisionSchema),
  namingAccess: z.strictObject({ canAdmin: z.boolean(), canRegister: z.boolean(), administrationStations: z.array(z.string()).max(50) }).optional(),
});
export const productBootstrapSchema = z.object({
  contractVersion: z.literal(1), identity: z.object({ userId: id, actorId: id, name: z.string(), username: z.string() }), csrfToken: id, expiresAt: z.iso.datetime(),
  tenants: z.array(z.object({ id, name: z.string(), role: z.enum(["tenant-admin", "member"]) })), workspaces: z.array(productWorkspaceSchema), globalModules: z.array(productGlobalModuleDecisionSchema), revision: id,
});
export const productModuleAdmissionSchema = z.object({ contractVersion: z.literal(1), workspace: productWorkspaceSchema, module: productModuleDecisionSchema, revision: id });
export const productGlobalModuleAdmissionSchema = z.object({ contractVersion: z.literal(1), scope: z.literal("global"), module: productGlobalModuleDecisionSchema, revision: id });
export const productInvitationAdmissionSchema = z.object({ contractVersion: z.literal(1), purpose: z.literal("invitation-redemption"), revision: id });
export const productAdministrationWorkspaceSchema = productWorkspaceSchema.omit({ modules: true });
export type ProductAdministrationWorkspace = z.infer<typeof productAdministrationWorkspaceSchema>;

export const productAdministrationContextSchema = z.object({
  operator: z.boolean(), deploymentMode: z.enum(["shared", "dedicated"]),
  tenants: z.array(z.object({ id, name: z.string().min(1).max(120), role: z.enum(["tenant-admin", "member"]) })),
  workspaces: z.array(productAdministrationWorkspaceSchema),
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
export const productMembershipListSchema = z.object({ memberships: z.array(z.object({ actorId: id, role: z.enum(["member", "tenant-admin"]), revoked: z.union([z.literal(0), z.literal(1)]) })) });
export type ProductMembershipList = z.infer<typeof productMembershipListSchema>;
export const productMembershipSavedSchema = z.object({ actorId: id, role: z.enum(["member", "tenant-admin"]) });
export const productGrantListSchema = z.object({ grants: z.array(z.object({ actorId: id, role: z.enum(["observer", "airport-agent", "facilitator", "administrator"]), airlines: z.array(z.string()).max(50), stations: z.array(z.string()).max(50), capabilities: z.array(z.string()).optional(), version: z.number().int().nonnegative(), revoked: z.union([z.literal(0), z.literal(1)]) })) });
export type ProductGrantList = z.infer<typeof productGrantListSchema>;
export const productCapabilityCatalogSchema = z.object({ capabilities: z.array(z.object({ id, kind: z.enum(["read", "action"]) })) });
export type ProductCapabilityCatalog = z.infer<typeof productCapabilityCatalogSchema>;
export const productWorkspaceInvitationSchema = z.object({ token: id, expiresAt: z.iso.datetime(), workspaceId: id, role: z.enum(["observer", "airport-agent", "facilitator", "administrator"]) });
export type ProductWorkspaceInvitation = z.infer<typeof productWorkspaceInvitationSchema>;
export const productInvitationRedeemedSchema = z.object({ workspaceId: id, tenantId: id, role: z.enum(["observer", "airport-agent", "facilitator", "administrator"]) });
export type ProductInvitationRedeemed = z.infer<typeof productInvitationRedeemedSchema>;
export const productRevokedSchema = z.object({ status: z.literal("revoked") });
