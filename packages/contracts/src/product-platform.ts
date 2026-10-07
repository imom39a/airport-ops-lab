import type { WorkspaceContext } from "./platform.js";
import { z } from "zod";

export type ProductModuleId = "station-board";
export type ModuleStatus = "ready" | "denied" | "unavailable" | "withdrawn";
export interface ProductModuleDecision {
  id: ProductModuleId;
  available: boolean;
  authorized: boolean;
  rollout: boolean;
  status: ModuleStatus;
  revision: string;
}
export interface ProductWorkspace extends WorkspaceContext {
  visibilityVersion: number;
  modules: ProductModuleDecision[];
}
export interface ProductBootstrap {
  contractVersion: 1;
  identity: { userId: string; actorId: string; name: string; username: string };
  csrfToken: string;
  expiresAt: string;
  tenants: { id: string; name: string; role: "tenant-admin" | "member" | "visitor" }[];
  workspaces: ProductWorkspace[];
  revision: string;
}
export interface ProductModuleAdmission {
  contractVersion: 1;
  workspace: ProductWorkspace;
  module: ProductModuleDecision;
  revision: string;
}
const id = z.string().min(1).max(160);
export const productModuleDecisionSchema = z.object({ id: z.literal("station-board"), available: z.boolean(), authorized: z.boolean(), rollout: z.boolean(), status: z.enum(["ready", "denied", "unavailable", "withdrawn"]), revision: id });
export const productWorkspaceSchema = z.object({
  id, tenantId: id, name: z.string().min(1).max(120), mode: z.enum(["demo", "training", "connected"]), role: z.enum(["observer", "airport-agent", "facilitator", "administrator"]),
  airlines: z.array(z.string()).max(50), stations: z.array(z.string()).max(50), sourceGeneration: z.number(), capabilities: z.array(z.string()).optional(), visibilityVersion: z.number(), modules: z.array(productModuleDecisionSchema),
});
export const productBootstrapSchema = z.object({
  contractVersion: z.literal(1), identity: z.object({ userId: id, actorId: id, name: z.string(), username: z.string() }), csrfToken: id, expiresAt: z.iso.datetime(),
  tenants: z.array(z.object({ id, name: z.string(), role: z.enum(["tenant-admin", "member"]) })), workspaces: z.array(productWorkspaceSchema), revision: id,
});
export const productModuleAdmissionSchema = z.object({ contractVersion: z.literal(1), workspace: productWorkspaceSchema, module: productModuleDecisionSchema, revision: id });
