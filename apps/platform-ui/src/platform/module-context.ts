import { createContext, useContext } from "react";
import type { ProductAdministrationWorkspace, ProductGlobalModuleId, ProductWorkspace } from "@airline/contracts";
import type { OperationalContext, OperationalTransport } from "@airline/operational-client";
import type { OperatingRuntimeController, OriginalOperationsController } from "../runtime/contracts";
import type { NamingController, SourceOriginalOperationsController, PartyOriginalOperationsController } from "../runtime";
export interface ModuleContext { runtime: OperatingRuntimeController; naming: NamingController; operations: Pick<OperationalContext, "capture">; transport: OperationalTransport; originals: OriginalOperationsController & SourceOriginalOperationsController & PartyOriginalOperationsController; featureStorage: Pick<Storage, "getItem" | "setItem" | "removeItem">; workspace: ProductWorkspace; actorId: string; contextKey: string; generation: number; refreshAccess: () => Promise<void> }
export const ActiveModuleContext = createContext<ModuleContext | undefined>(undefined);
/** Public shell contract. Modules retain their own domain state. */
export function useModuleContext() {
  const context = useContext(ActiveModuleContext);
  if (!context) throw new Error("A current module context is required.");
  return context;
}
export interface GlobalModuleContext {
  moduleId: ProductGlobalModuleId;
  identity: { actorId: string; name: string; username?: string };
  contextKey: string;
  scopeRevision: string;
  purpose?: "administration" | "invitation-redemption";
  selectScope: (tenantId: string | null, workspace?: ProductAdministrationWorkspace) => void;
  returnDestination?: { path: string; label: string; available: boolean };
  operations: Pick<OperationalContext, "capture">;
  transport: OperationalTransport;
  refreshAccess: () => Promise<void>;
}
export const ActiveGlobalModuleContext = createContext<GlobalModuleContext | undefined>(undefined);
export function useGlobalModuleContext() {
  const context = useContext(ActiveGlobalModuleContext);
  if (!context) throw new Error("A current global module context is required.");
  return context;
}
