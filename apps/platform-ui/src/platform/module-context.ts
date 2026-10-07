import { createContext, useContext } from "react";
import type { ProductWorkspace } from "@airline/contracts";
export interface ModuleContext { workspace: ProductWorkspace; actorId: string; contextKey: string; generation: number; refreshAccess: () => Promise<void> }
export const ActiveModuleContext = createContext<ModuleContext | undefined>(undefined);
/** Public shell contract. Modules retain their own domain state. */
export function useModuleContext() {
  const context = useContext(ActiveModuleContext);
  if (!context) throw new Error("A current module context is required.");
  return context;
}
