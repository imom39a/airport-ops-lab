import type { IntegrationContext } from "./integrations/runtime.js";
import type { WorkspaceAccess } from "./tenancy.js";
import { HttpError } from "./auth.js";

const signature = (access: WorkspaceAccess) => JSON.stringify([
  access.role, access.canAdmin, access.canOperate, access.visibilityVersion,
  access.airlines, access.stations, access.capabilities,
]);

/** Share resource scope while each credential realm supplies its own live check. */
export function workspaceReadContext(access: WorkspaceAccess, current: () => WorkspaceAccess): IntegrationContext {
  const captured = signature(access);
  return {
    workspaceId: access.id, tenantId: access.tenantId, actorId: access.actorId,
    canAdmin: access.canAdmin, canOperate: access.canOperate && access.mode === "connected",
    airlines: access.airlines, stations: access.stations, capabilities: access.capabilities,
    visibilityVersion: access.visibilityVersion,
    authorize: () => {
      if (captured !== signature(current())) throw new HttpError(409, "VIEW_SCOPE_CHANGED", "Your workspace grant changed. Refresh the authorized snapshot.");
      return true;
    },
  };
}
