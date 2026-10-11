import {
  ADMINISTRATION_EFFECTS, administrationConstraintsSchema, administrationOperationSchema,
  type AgentDomainConstraints, type AgentExecutionPermission, type AgentTaskScope, type AdministrationOperation,
} from "@airline/contracts";
import { canonical, digest, HttpError } from "../auth.js";
import type { Store } from "../store.js";
import type { ProductIdentity } from "../product-identity.js";
import type { DeploymentOperators } from "../deployment-operators.js";
import type { Tenancy } from "../tenancy.js";
import type { AgentAuthorizationProfile, AgentDomainAuthorization } from "./authorization.js";
import { administrationScopePayloadSchema, administrationRecord, savedAdministrationDraft, type AdministrationRecord } from "./administration-state.js";

export const ADMINISTRATION_PERMISSIONS: AgentExecutionPermission[] = ["ai.context.read", "ai.tasks.create", "ai.tasks.delegate", "ai.tasks.read", "ai.tasks.review", "ai.tasks.approve", "ai.admin.read", "ai.admin.accounts.write", "ai.admin.tenants.write", "ai.admin.workspaces.write", "ai.admin.memberships.write", "ai.admin.grants.write"];
export const ADMINISTRATION_TOOL_PERMISSIONS: Record<AdministrationOperation["tool"], AgentExecutionPermission> = {
  "admin.account.create": "ai.admin.accounts.write", "admin.account.lifecycle": "ai.admin.accounts.write", "admin.tenant.create": "ai.admin.tenants.write",
  "admin.workspace.create": "ai.admin.workspaces.write", "admin.membership.assign": "ai.admin.memberships.write", "admin.membership.withdraw": "ai.admin.memberships.write",
  "admin.grant.assign": "ai.admin.grants.write", "admin.grant.withdraw": "ai.admin.grants.write", "admin.environment.participation": "ai.admin.grants.write", "admin.environment.replace": "ai.admin.workspaces.write",
};
export function adminDenied(message = "Current native and AI authority do not permit this Administration action."): never { throw new HttpError(403, "AGENT_AUTHORITY_DENIED", message); }
export function adminConstraints(input: AgentDomainConstraints) {
  if (input.constraintTypeId === "foundation.none" && input.constraintVersion === 1 && Object.keys(input.payload).length === 0)
    return { constraintTypeId: "administration.tools" as const, constraintVersion: 1 as const, payload: { tools: [] } };
  const result = administrationConstraintsSchema.safeParse(input);
  if (!result.success) throw new HttpError(400, "ADMIN_CONSTRAINT_INVALID", "Use the compiled Administration tool allowlist.");
  return result.data;
}
export function adminScope(input: AgentTaskScope) {
  if (input.scopeTypeId !== "administration.workflow" || input.scopeVersion !== 1)
    throw new HttpError(400, "ADMIN_SCOPE_INVALID", "Use the compiled Administration workflow scope.");
  const result = administrationScopePayloadSchema.safeParse(input.payload);
  if (!result.success) throw new HttpError(400, "ADMIN_SCOPE_INVALID", "Use a bounded exact Administration plan.");
  return result.data;
}
export function nativeEpoch(store: Store, actorId: string, kind: "tenant" | "workspace", resourceId: string) {
  return store.get<{ epoch: number }>("SELECT epoch FROM agent_native_authority_epochs WHERE kind=? AND resource_id=? AND actor_id=?", kind, resourceId, actorId)?.epoch ?? 0;
}
export function nativeDirectoryDigest(store: Store, actorId: string) {
  return digest(canonical(store.all("SELECT kind,resource_id,epoch FROM agent_native_authority_epochs WHERE actor_id=? ORDER BY kind,resource_id", actorId)));
}
export function adminResource(task: AdministrationRecord, reference: { id: string } | { fromStep: string }, kind: "actor" | "tenant" | "workspace", allowPending = false): string | undefined {
  if ("id" in reference) return reference.id;
  const creator = task.steps.find(step => step.id === reference.fromStep);
  const expected = kind === "actor" ? "admin.account.create" : kind === "tenant" ? "admin.tenant.create" : "admin.workspace.create";
  if (!creator || creator.operation.tool !== expected) adminDenied("A resource reference must name its approved creation step.");
  const receipt = task.receipts.find(receipt => receipt.stepId === creator.id);
  if (receipt?.resourceId) return receipt.resourceId;
  if (!allowPending) adminDenied("The approved predecessor has no committed receipt.");
  return undefined;
}
export function administrationProfile(store: Store, identity: ProductIdentity | undefined, tenancy: Tenancy, operators: DeploymentOperators): AgentAuthorizationProfile {
  function authorize(context: AgentDomainAuthorization): true {
    const scope = adminScope(context.scope), ceiling = adminConstraints(context.domainConstraints), target = context.authorityTarget;
    if (!identity?.namedAccount(context.actorId)?.enabled || !context.permissions.includes("ai.admin.read")) adminDenied();
    const native = { actor_id: context.actorId, staff: 0 };
    if (target.kind === "platform") { if (!operators.has(context.actorId)) adminDenied(); }
    else if (target.kind === "tenant") tenancy.requireAdmin(target.tenantId, context.actorId);
    else tenancy.access(target.workspaceId, native, "admin");
    const task = administrationRecord(store, savedAdministrationDraft(store, scope.workflowId));
    if (task.ownerActorId !== context.actorId || canonical(task.authorityTarget) !== canonical(target)) adminDenied();
    if (scope.stage === "read") {
      if (scope.steps.length || scope.fences.length || context.mode !== "investigate" || context.effect || scope.readNativeDigest !== nativeDirectoryDigest(store, context.actorId)) adminDenied("Native directory authority changed while planning.");
      return true;
    }
    if (context.effect && (!task.approvedByActorId || task.approvedByActorId !== context.actorId || ["stopped", "blocked"].includes(task.status))
      || canonical(scope.steps) !== canonical(task.steps) || canonical(scope.fences) !== canonical(task.fences)) adminDenied("Only the exact reviewed plan can execute.");
    for (const fence of context.effect ? [...scope.fences, ...task.createdAuthorityFences] : []) if (nativeEpoch(store, context.actorId, fence.kind, fence.resourceId) !== fence.epoch)
      adminDenied("Native authority changed after planning. Start a new task.");
    const pending = task.steps.filter(step => !task.receipts.some(receipt => receipt.stepId === step.id));
    for (const step of pending) {
      const operation = administrationOperationSchema.parse(step.operation);
      if (!ceiling.payload.tools.includes(operation.tool) || !context.permissions.includes(ADMINISTRATION_TOOL_PERMISSIONS[operation.tool])) adminDenied();
      if (operation.tool === "admin.account.create" || operation.tool === "admin.account.lifecycle" || operation.tool === "admin.tenant.create") {
        if (target.kind !== "platform" || !operators.has(context.actorId)) adminDenied("Account-wide and deployment changes require explicit platform authority.");
        if (operation.tool === "admin.account.lifecycle" && identity.accountView(operation.actorId).authorizationRevision !== operation.expectedRevision)
          throw new HttpError(409, "ACCOUNT_CHANGED", "The planned account revision changed.");
        continue;
      }
      const tenantId = "tenant" in operation ? adminResource(task, operation.tenant, "tenant", true) : undefined;
      const workspaceId = "workspace" in operation && (operation.tool === "admin.grant.assign" || operation.tool === "admin.grant.withdraw" || operation.tool === "admin.environment.participation" || operation.tool === "admin.environment.replace") ? adminResource(task, operation.workspace, "workspace", true) : undefined;
      if (tenantId) {
        if (target.kind === "workspace" || target.kind === "tenant" && target.tenantId !== tenantId) adminDenied("This installation cannot cross its exact target.");
        tenancy.requireAdmin(tenantId, context.actorId);
      } else if ("tenant" in operation && target.kind !== "platform") adminDenied();
      if (workspaceId) {
        const access = tenancy.access(workspaceId, native, "admin");
        if (target.kind === "tenant" && access.tenantId !== target.tenantId || target.kind === "workspace" && workspaceId !== target.workspaceId) adminDenied();
        if (operation.tool === "admin.grant.assign") tenancy.assertDelegatedScope(access, operation.grant);
      } else if ("workspace" in operation && operation.tool !== "admin.workspace.create" && target.kind !== "platform") adminDenied();
      if (operation.tool === "admin.environment.participation" || operation.tool === "admin.environment.replace") {
        const environment = store.get("SELECT workspace_id,current_run_id,generation,lifecycle FROM synthetic_environments WHERE id=?", operation.environmentId);
        if (!environment || environment.workspace_id !== workspaceId) adminDenied("The exact environment workspace changed.");
        if (operation.tool === "admin.environment.participation") {
          const actorId = adminResource(task, operation.subject, "actor", true);
          const version = store.get("SELECT version FROM environment_participations WHERE environment_id=? AND actor_id=?", operation.environmentId, actorId)?.version ?? 0;
          if (version !== operation.expectedVersion) adminDenied("Environment participation changed after planning.");
        } else if (environment.lifecycle !== "autonomous" || environment.current_run_id !== operation.expectedRunId || environment.generation !== operation.expectedGeneration)
          adminDenied("The exact shared execution changed after planning.");
      }
      if ("subject" in operation) adminResource(task, operation.subject, "actor", true);
    }
    if (context.effect && !pending.some(step => step.operation.tool === context.effect)) adminDenied("This effect is outside the remaining approved steps.");
    return true;
  }
  return {
    descriptor: { contractVersion: 1, profileId: "administration.v1", profileVersion: 1, label: "Administration", domainId: "administration", authorityTargetKinds: ["platform", "tenant", "workspace"], executable: true, admitAuthorization: true, permissions: ADMINISTRATION_PERMISSIONS, allowedEffects: [...ADMINISTRATION_EFFECTS] },
    parseScope(input) { const payload = adminScope(input); return { scopeTypeId: "administration.workflow", scopeVersion: 1, payload }; },
    parseConstraints(input) { adminConstraints(input); return input; },
    containsConstraints(parent, child) { const tools = adminConstraints(parent).payload.tools; return adminConstraints(child).payload.tools.every(tool => tools.includes(tool)); },
    authorize,
  };
}
