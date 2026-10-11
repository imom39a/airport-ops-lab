import { z } from "zod";
import {
  ADMINISTRATION_EFFECTS, administrationOperationSchema, administrationTaskSchema,
  agentTaskActionSchema, agentTaskPayloadSchema, type AdministrationStep,
  type AgentTaskAction, type AgentTaskProposal, type AgentTaskScope, type AgentTypedValue,
} from "@airline/contracts";
import { canonical, digest, HttpError } from "../auth.js";
import type { SyntheticEnvironments } from "../synthetic-environments.js";
import type { Authority } from "../authority.js";
import type { Store } from "../store.js";
import type { ProductIdentity } from "../product-identity.js";
import type { ProductPlatform } from "../product-platform.js";
import type { Tenancy } from "../tenancy.js";
import type { DeploymentOperators } from "../deployment-operators.js";
import type { AgentRuntimeDomain, AgentRecipeContext, AgentLocalTool, AgentToolContext, TaskPayload } from "./runtime-types.js";
import {
  administrationProfile, ADMINISTRATION_TOOL_PERMISSIONS, adminDenied, adminResource, adminScope, nativeEpoch,
} from "./administration-profile.js";
import {
  AdministrationTasks, administrationRecord, administrationToolReceiptSchema, savedAdministrationDraft,
  type AdministrationRecord,
} from "./administration-state.js";

export interface AdministrationDomainDependencies {
  store: Store;
  identity: ProductIdentity;
  tenancy: Tenancy;
  operators: DeploymentOperators;
  platform: ProductPlatform;
  environments?: SyntheticEnvironments;
  authority?: Authority;
  now(): number;
}
export const ADMINISTRATION_RECIPE_ID = "administration.approved-plan";
export const administrationRecipeInputSchema = z.strictObject({ workflowId: z.uuid(), planDigest: z.string().regex(/^[a-f0-9]{64}$/) });
const toolInputSchema = z.strictObject({ stepId: z.uuid(), operation: administrationOperationSchema });
const passwordSchema = z.strictObject({ password: z.string().min(12).max(128) });
const payload = (value: unknown): TaskPayload => agentTaskPayloadSchema.parse(value);
const typed = (typeId: string, value: unknown): AgentTypedValue => ({ typeId, version: 1, payload: payload(value) });
export function administrationToolId(step: AdministrationStep) {
  return step.operation.tool === "admin.account.lifecycle" && step.operation.action === "reset" ? "admin.account.reset" : step.operation.tool;
}
export function administrationStepDependencies(task: AdministrationRecord, step: AdministrationStep) {
  return digest(canonical({ workflowId: task.id, planDigest: task.planDigest, fences: task.fences, stepId: step.id }));
}
/** Native tool effects use the shared broker's final transaction and original receipt. */
export function administrationDomain(deps: AdministrationDomainDependencies): AgentRuntimeDomain {
  const { store, identity, tenancy, operators } = deps;
  const workflows = new AdministrationTasks(store, deps.now);
  const profile = administrationProfile(store, identity, tenancy, operators);
  function workflow(context: Pick<AgentRecipeContext, "task">) {
    const scope = adminScope(context.task.scope), task = workflows.get(scope.workflowId);
    const input = administrationRecipeInputSchema.parse(context.task.recipeInput);
    if (input.workflowId !== task.id || input.planDigest !== task.planDigest || scope.stage !== "execute"
      || context.task.ownerActorId !== task.ownerActorId || context.task.installationId !== task.installationId
      || context.task.agentActorId !== task.agentActorId || canonical(context.task.authorityTarget) !== canonical(task.authorityTarget)
      || canonical(scope.steps) !== canonical(task.steps) || canonical(scope.fences) !== canonical(task.fences)
      || task.executionTaskId && task.executionTaskId !== context.task.taskId) adminDenied("Use this workflow's original shared execution.");
    return task;
  }
  function validateProposal(context: AgentRecipeContext, proposal: AgentTaskProposal) {
    const task = workflow(context), input = toolInputSchema.parse(proposal.input), step = task.steps.find(step => step.id === input.stepId);
    const plan = context.task.plans.find(plan => plan.id === proposal.planId);
    const proposalIds = plan?.proposalIds ?? [];
    const precedingOriginals = new Set(context.task.actions.filter(action => action.state === "committed" && !proposalIds.includes(action.proposalId))
      .map(action => toolInputSchema.parse(action.intent.payload).stepId));
    const expectedSteps = task.steps.filter(step => !precedingOriginals.has(step.id)).map(step => step.id);
    const planSteps = proposalIds.map(id => context.task.proposals.find(proposal => proposal.id === id)?.stepId);
    if (!plan || canonical(planSteps) !== canonical(expectedSteps) || !step || proposal.stepId !== step.id
      || !proposalIds.includes(proposal.id) || proposal.planOrdinal !== proposalIds.indexOf(proposal.id) + 1
      || proposal.toolId !== administrationToolId(step) || proposal.toolVersion !== 1
      || canonical(input.operation) !== canonical(step.operation)
      || proposal.dependenciesDigest !== administrationStepDependencies(task, step)
      || canonical(proposal.presentation) !== canonical(typed("administration.action", { label: step.label, stepId: step.id })))
      throw new HttpError(409, "ADMIN_PLAN_CHANGED", "The exact approved Administration action changed.");
    return { task, step };
  }
  function pendingStep(context: AgentToolContext) {
    const { task, step } = validateProposal(context, context.proposal);
    if (task.executionTaskId !== context.task.taskId || workflows.remaining(task)[0]?.id !== step.id)
      adminDenied("Only the next approved step can commit.");
    const operation = step.operation;
    if ("subject" in operation) adminResource(task, operation.subject, "actor");
    if ("tenant" in operation) adminResource(task, operation.tenant, "tenant");
    if (operation.tool === "admin.grant.assign" || operation.tool === "admin.grant.withdraw" || operation.tool === "admin.environment.participation" || operation.tool === "admin.environment.replace") adminResource(task, operation.workspace, "workspace");
    return { task, step };
  }
  function commitNative(task: AdministrationRecord, step: AdministrationStep, hash?: string) {
    const operation = step.operation, agent = task.agentActorId, native = { actor_id: task.ownerActorId, staff: 0 };
    const current = () => { if (!identity.namedAccount(task.ownerActorId)?.enabled) adminDenied(); return native; };
    switch (operation.tool) {
      case "admin.account.create": if (!hash) adminDenied(); return identity.commitAgentAccount(operation.account, hash, agent).actorId;
      case "admin.account.lifecycle": return identity.commitAgentLifecycle(operation.actorId, operation.action, operation.expectedRevision, agent, hash).actorId;
      case "admin.tenant.create": return tenancy.createTenantAuthorized(native, { name: operation.name }, () => { if (!operators.has(task.ownerActorId)) adminDenied(); return current(); }, agent).id;
      case "admin.workspace.create": return tenancy.createWorkspaceAuthorized(adminResource(task, operation.tenant, "tenant")!, native, operation.workspace, current, agent).id;
      case "admin.membership.assign": { const actorId = adminResource(task, operation.subject, "actor")!; tenancy.setMembership(adminResource(task, operation.tenant, "tenant")!, native, { actorId, role: operation.role }, current, agent); return actorId; }
      case "admin.membership.withdraw": { const actorId = adminResource(task, operation.subject, "actor")!; tenancy.revokeMembership(adminResource(task, operation.tenant, "tenant")!, actorId, native, current, agent); return actorId; }
      case "admin.grant.assign": { const workspaceId = adminResource(task, operation.workspace, "workspace")!; tenancy.setGrant(workspaceId, native, { actorId: adminResource(task, operation.subject, "actor")!, ...operation.grant }, current, agent); return workspaceId; }
      case "admin.environment.participation": {
        if (!deps.environments) adminDenied("Synthetic environment administration is unavailable.");
        deps.environments.setParticipation(operation.environmentId, adminResource(task, operation.subject, "actor")!, operation.role, current(), operation.revoked);
        return adminResource(task, operation.workspace, "workspace")!;
      }
      case "admin.environment.replace": {
        if (!deps.environments || !deps.authority) adminDenied("Synthetic environment replacement is unavailable.");
        deps.environments.replaceOperations(operation.environmentId, operation.expectedRunId, operation.expectedGeneration, current(), deps.authority);
        return adminResource(task, operation.workspace, "workspace")!;
      }
      case "admin.grant.withdraw": { const workspaceId = adminResource(task, operation.workspace, "workspace")!; tenancy.revokeWorkspace(workspaceId, adminResource(task, operation.subject, "actor")!, native, current, agent); return workspaceId; }
    }
  }
  function validateReceipt(receipt: AgentTypedValue, action: AgentTaskAction, scope: AgentTaskScope) {
    const input = toolInputSchema.parse(action.intent.payload), original = adminScope(scope).steps.find(step => step.id === input.stepId);
    const result = administrationToolReceiptSchema.parse(receipt.payload), saved = result.receipt, execution = action.execution;
    if (receipt.typeId !== "administration.local-receipt" || receipt.version !== 1 || !original
      || action.toolId !== administrationToolId(original) || action.toolVersion !== 1
      || canonical(input.operation) !== canonical(original.operation) || saved.stepId !== original.id || saved.tool !== original.operation.tool
      || saved.summary !== original.label || saved.intentDigest !== action.intentDigest
      || saved.agentActorId !== execution.agentActorId || saved.delegatorActorId !== execution.delegatorActorId
      || saved.approverActorId !== execution.approverActorId || saved.mandateId !== execution.mandateId
      || saved.authorizationId !== action.taskId || !saved.resourceId)
      throw new HttpError(409, "ADMIN_ORIGINAL_MISMATCH", "The original Administration receipt differs.");
    const operation = original.operation;
    const existing = operation.tool === "admin.account.lifecycle" ? operation.actorId
      : operation.tool === "admin.grant.assign" || operation.tool === "admin.grant.withdraw" || operation.tool === "admin.environment.participation" || operation.tool === "admin.environment.replace" ? "id" in operation.workspace ? operation.workspace.id : undefined
        : "subject" in operation && "id" in operation.subject ? operation.subject.id : undefined;
    if (existing && saved.resourceId !== existing) throw new HttpError(409, "ADMIN_ORIGINAL_MISMATCH", "The original target differs.");
    const fenceKind = operation.tool === "admin.tenant.create" ? "tenant" : operation.tool === "admin.workspace.create" ? "workspace" : undefined;
    if (fenceKind ? result.authorityFence?.kind !== fenceKind || result.authorityFence.resourceId !== saved.resourceId : result.authorityFence !== null)
      throw new HttpError(409, "ADMIN_ORIGINAL_MISMATCH", "The original creation authority differs.");
  }
  const tools: AgentLocalTool[] = [...ADMINISTRATION_EFFECTS, "admin.account.reset" as const].map(id => {
    const effect = id === "admin.account.reset" ? "admin.account.lifecycle" : id;
    return {
      id, version: 1, effect, permission: ADMINISTRATION_TOOL_PERMISSIONS[effect],
      ...(id === "admin.account.create" || id === "admin.account.reset" ? { secureInput: {
        typeId: "administration.password", version: 1, parse: (value: TaskPayload) => payload(passwordSchema.parse(value)),
      } } : {}),
      parseInput(value: TaskPayload) {
        const input = toolInputSchema.parse(value), operation = input.operation;
        if (operation.tool !== effect || (id === "admin.account.reset") !== (operation.tool === "admin.account.lifecycle" && operation.action === "reset"))
          throw new HttpError(400, "ADMIN_TOOL_INPUT_INVALID", "Use the registered exact Administration action.");
        return payload(input);
      },
      async prepare(context: AgentToolContext) {
        const { step } = pendingStep(context);
        await deps.platform.administrationForActor(context.task.ownerActorId);
        const hash = step.needsSecret ? await identity.preparePassword(passwordSchema.parse(context.secureInput).password) : undefined;
        await deps.platform.administrationForActor(context.task.ownerActorId);
        return { commit: () => {
          context.finalWitness();
          const { task, step: current } = pendingStep(context);
          const resourceId = commitNative(task, current, hash), execution = context.execution;
          const receipt = administrationTaskSchema.shape.receipts.element.parse({ stepId: current.id, tool: current.operation.tool, resourceId, summary: current.label,
            agentActorId: execution.agentActorId, delegatorActorId: execution.delegatorActorId, approverActorId: execution.approverActorId,
            mandateId: execution.mandateId, authorizationId: execution.taskId,
            intentDigest: digest(canonical({ typeId: context.proposal.toolId, version: context.proposal.toolVersion, payload: context.proposal.input })),
            committedAt: new Date(deps.now()).toISOString() });
          const kind = current.operation.tool === "admin.tenant.create" ? "tenant" : current.operation.tool === "admin.workspace.create" ? "workspace" : undefined;
          const authorityFence = kind ? { kind, resourceId, epoch: nativeEpoch(store, task.ownerActorId, kind, resourceId) } : null;
          return typed("administration.local-receipt", administrationToolReceiptSchema.parse({ receipt, authorityFence }));
        } };
      },
      recover(action: AgentTaskAction, scope: AgentTaskScope) {
        const row = store.get<{ record: string }>("SELECT record FROM agent_actions WHERE id=? AND task_id=? AND operation_id=? AND agent_actor_id=?",
          action.id, action.taskId, action.operationId, action.execution.agentActorId);
        if (!row) return undefined;
        const original = agentTaskActionSchema.parse(JSON.parse(row.record));
        if (canonical(original.intent) !== canonical(action.intent) || original.intentDigest !== action.intentDigest || canonical(original.execution) !== canonical(action.execution))
          throw new HttpError(409, "ADMIN_ORIGINAL_MISMATCH", "The retained original differs.");
        if (original.state !== "committed" || !original.receipt) return undefined;
        validateReceipt(original.receipt, action, scope); return original.receipt;
      },
      validateReceipt(receipt, context) { validateReceipt(receipt, context.action, context.scope); },
    } satisfies AgentLocalTool;
  });
  return { profile, initialize() {
    for (const row of store.all<{ id: string }>("SELECT id FROM administration_workflows WHERE json_extract(record,'$.status')='planning'")) {
      const draft = savedAdministrationDraft(store, row.id);
      workflows.save({ ...administrationRecord(store, draft), status: "blocked", problem: "Planning was interrupted. Start a new request." });
    }
  }, recipes: [{
    id: ADMINISTRATION_RECIPE_ID, version: 1, scopeTypeId: "administration.workflow", scopeVersion: 1,
    readPermission: "ai.admin.read", dispatchMode: "explicit", inputSchema: administrationRecipeInputSchema, controlInputSchema: administrationRecipeInputSchema, tools,
    validateInput(input, mode, effects) {
      const selected = administrationRecipeInputSchema.parse(input), task = workflows.get(selected.workflowId);
      if (mode !== "resolve" || selected.planDigest !== task.planDigest || !task.steps.length
        || canonical([...new Set(task.steps.map(step => step.operation.tool))].sort()) !== canonical([...effects].sort()))
        throw new HttpError(400, "ADMIN_PLAN_INVALID", "Use the exact resolved plan and effect mandate.");
    },
    async revalidate(context) { const task = workflow(context); await deps.platform.administrationForActor(task.ownerActorId); workflow(context); },
    async inspect(context) { const task = workflow(context); return payload({ workflowId: task.id, planDigest: task.planDigest, completedStepIds: task.receipts.map(receipt => receipt.stepId) }); },
    next(context) {
      const task = workflow(context);
      if (task.receipts.length === task.steps.length) return { kind: "complete", status: "completed", disposition: "resolved",
        summary: "Every approved Administration action has an original committed receipt.",
        criteria: [{ id: "administration.plan", status: "satisfied", reason: "All exact ordered steps committed through registered native tools." }], artifacts: [] };
      return { kind: "plan", presentation: typed("administration.plan", { workflowId: task.id, planDigest: task.planDigest, actions: task.steps.map(step => step.label) }),
        steps: workflows.remaining(task).map(step => ({ kind: "proposal", stepId: step.id, toolId: administrationToolId(step), toolVersion: 1,
          input: payload({ stepId: step.id, operation: step.operation }), presentation: typed("administration.action", { label: step.label, stepId: step.id }),
          dependenciesDigest: administrationStepDependencies(task, step) })) };
    },
    validateProposal(context, proposal) { validateProposal(context, proposal); },
  }] };
}
