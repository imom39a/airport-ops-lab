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
  createWorkspace(authority: CredentialAuthority, tenantId: string, input: unknown) {
    return this.tenancy.createWorkspaceAuthorized(tenantId, authority.current(), input, () => authority.current());
  }
  workspace(authority: CredentialAuthority, workspaceId: string) {
    const workspace = this.tenancy.access(workspaceId, authority.current(), "read");
    authority.current();
    return { ...workspace, sourceGeneration: workspace.mode === "demo" ? 0 : this.generation(workspace.id) };
  }
  tenantWorkspaces(authority: CredentialAuthority, tenantId: string) {
    this.tenancy.requireAdmin(tenantId, authority.current().actor_id);
    const workspaces = this.context(authority).workspaces.filter(workspace => workspace.tenantId === tenantId);
    this.tenancy.requireAdmin(tenantId, authority.current().actor_id);
    return { workspaces };
  }
  memberships(authority: CredentialAuthority, tenantId: string) {
    return this.tenancy.memberships(tenantId, authority.current(), () => authority.current());
  }
  setMembership(authority: CredentialAuthority, tenantId: string, input: unknown) {
    return this.tenancy.setMembership(tenantId, authority.current(), input, () => authority.current());
  }
  revokeMembership(authority: CredentialAuthority, tenantId: string, actorId: string) {
    this.tenancy.revokeMembership(tenantId, actorId, authority.current(), () => authority.current());
    return { status: "revoked" as const };
  }
  grants(authority: CredentialAuthority, workspaceId: string) {
    return this.tenancy.grants(workspaceId, authority.current(), () => authority.current());
  }
  setGrant(authority: CredentialAuthority, workspaceId: string, input: unknown) {
    return this.tenancy.setGrant(workspaceId, authority.current(), input, () => authority.current());
  }
  revokeGrant(authority: CredentialAuthority, workspaceId: string, actorId: string) {
    this.tenancy.revokeWorkspace(workspaceId, actorId, authority.current(), () => authority.current());
    return { status: "revoked" as const };
  }
  capabilityCatalog(authority: CredentialAuthority, workspaceId: string) {
    return this.tenancy.capabilityCatalog(workspaceId, authority.current(), () => authority.current());
  }
  invite(authority: CredentialAuthority, workspaceId: string, input: unknown) {
    return this.tenancy.invite(workspaceId, authority.current(), input, () => authority.current());
  }
  redeem(authority: CredentialAuthority, token: string) {
    return this.tenancy.redeem(authority.current(), token, () => authority.current());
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
