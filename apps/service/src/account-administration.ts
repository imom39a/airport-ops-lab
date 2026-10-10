import { HttpError } from "./auth.js";
import type { CredentialAuthority } from "./credential-authority.js";
import type { DeploymentOperators } from "./deployment-operators.js";
import type { ProductIdentity } from "./product-identity.js";
import type { Tenancy } from "./tenancy.js";

/** Account-wide duties never follow from tenant or workspace administration. */
export class AccountAdministration {
  constructor(private readonly identity: ProductIdentity, private readonly tenancy: Tenancy, private readonly operators: DeploymentOperators) {}
  requireOperator(authority: CredentialAuthority) { return this.operators.require(authority); }
  private requireTenantAdministrator(authority: CredentialAuthority, tenantId: string) {
    const actor = authority.current();
    if (authority.reference.realm !== "product") throw new HttpError(403, "TENANT_ADMIN_REQUIRED", "A named tenant administrator is required.");
    try { this.tenancy.requireAdmin(tenantId, actor.actor_id); }
    catch (error) {
      if (!(error instanceof HttpError)) throw error;
      throw new HttpError(403, "TENANT_ADMIN_REQUIRED", "A current tenant administration grant is required.");
    }
  }
  list(authority: CredentialAuthority, query: unknown, tenantId?: string) {
    const current = () => tenantId === undefined ? this.requireOperator(authority) : this.requireTenantAdministrator(authority, tenantId);
    current();
    const result = this.identity.accounts(query, tenantId);
    current(); return result;
  }
  history(authority: CredentialAuthority) {
    this.requireOperator(authority);
    const result = this.identity.accountHistory();
    this.requireOperator(authority); return result;
  }
  create(authority: CredentialAuthority, input: unknown, revalidate: () => Promise<void>) {
    const actorId = this.requireOperator(authority).actor_id;
    return this.identity.provisionLive(input, { actorId, revalidate, assertCurrent: () => { this.requireOperator(authority); } });
  }
  lifecycle(authority: CredentialAuthority, targetActorId: string, input: unknown, revalidate: () => Promise<void>) {
    const actorId = this.requireOperator(authority).actor_id;
    return this.identity.lifecycleLive(targetActorId, input, { actorId, revalidate, assertCurrent: () => { this.requireOperator(authority); } });
  }
}
