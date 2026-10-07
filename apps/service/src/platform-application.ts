import { HttpError } from "./auth.js";
import type { CredentialAuthority } from "./credential-authority.js";
import type { DeploymentOperators } from "./deployment-operators.js";
import { Tenancy } from "./tenancy.js";

/** Shared administration effects; each route deliberately supplies one credential realm. */
export class PlatformApplication {
  constructor(private readonly tenancy: Tenancy, private readonly operators: DeploymentOperators, private readonly generation: (workspaceId: string) => number) {}
  context(authority: CredentialAuthority) {
    const actor = authority.current(), named = authority.reference.realm === "product";
    const context = this.tenancy.context(actor, !named);
    const result = {
      ...context, ...(named ? { deploymentMode: this.tenancy.deployment.mode } : {}),
      operator: named ? this.operators.has(actor.actor_id) : !!actor.staff,
      workspaces: context.workspaces.map(workspace => ({ ...workspace, sourceGeneration: workspace.mode === "demo" ? 0 : this.generation(workspace.id) })),
    };
    authority.current();
    return result;
  }
  createTenant(authority: CredentialAuthority, input: unknown) {
    const actor = authority.current();
    return this.tenancy.createTenantAuthorized(actor, input, () => {
      if (authority.reference.realm === "product") return this.operators.require(authority);
      const current = authority.current();
      if (!current.staff) throw new HttpError(403, "OPERATOR_REQUIRED", "Configured platform operator access is required.");
      return current;
    });
  }
  operatorAudit(authority: CredentialAuthority) {
    this.operators.require(authority);
    const result = this.operators.history();
    this.operators.require(authority);
    return result;
  }
  tenantAudit(authority: CredentialAuthority, tenantId: string) {
    const actor = authority.current();
    const result = this.tenancy.auditEntries(tenantId, actor.actor_id);
    this.tenancy.requireAdmin(tenantId, authority.current().actor_id);
    return result;
  }
}
