import { randomUUID } from "node:crypto";
import {
  administrationModelProposalSchema, administrationTaskCreateSchema, administrationTaskAnswerSchema, administrationTaskApproveSchema, administrationTaskExecuteSchema, administrationTaskStopSchema,
  type AdministrationTask, type AdministrationModelProposal, type AgentTaskView, type AgentAuthorityTarget, type AgentExecutionPermission, type AgentTaskScope,
} from "@airline/contracts";
import { canonical, digest, HttpError } from "../auth.js";
import type { CredentialAuthority } from "../credential-authority.js";
import type { DeploymentOperators } from "../deployment-operators.js";
import type { ProductIdentity } from "../product-identity.js";
import type { ProductPlatform } from "../product-platform.js";
import type { Store } from "../store.js";
import type { Tenancy } from "../tenancy.js";
import type { AgentAuthorization } from "./authorization.js";
import { AdministrationModel, rejectCredentialText, type AdministrationInventory } from "./administration-model.js";
import { ADMINISTRATION_TOOL_PERMISSIONS, adminConstraints, adminDenied, adminResource, nativeEpoch, nativeDirectoryDigest } from "./administration-profile.js";
import { AdministrationTasks, administrationRecord, type AdministrationRecord } from "./administration-state.js";
import type { AgentApplication } from "./application.js";
import { ADMINISTRATION_RECIPE_ID } from "./administration-domain.js";
import { answerAdministrationQuestion, resolveAdministrationPlan } from "./administration-planner.js";

/** Administration planning facade. Shared AgentApplication owns execution and recovery. */
export class AdministrationAgent {
  private readonly tasks: AdministrationTasks;
  private modelCalls = 0;
  constructor(
    private readonly store: Store, private readonly identity: ProductIdentity, private readonly tenancy: Tenancy,
    private readonly operators: DeploymentOperators, private readonly authorization: AgentAuthorization,
    private readonly platform: ProductPlatform, private readonly model: AdministrationModel, private readonly now: () => number, private readonly runtime: AgentApplication | undefined,
  ) { this.tasks = new AdministrationTasks(store, now); }
  private authority(credential: CredentialAuthority, installationId: string, permission: AgentExecutionPermission) {
    const current = this.authorization.executionAuthority(credential, installationId, permission);
    if (current.installation.profileId !== "administration.v1" || !current.grant.permissions.includes("ai.admin.read") || !current.grant.permissions.includes("ai.tasks.read")) adminDenied();
    return current;
  }
  private owner(credential: CredentialAuthority, id: string, permission: AgentExecutionPermission = "ai.tasks.read") {
    const task = this.tasks.get(id), current = this.authority(credential, task.installationId, permission);
    if (current.actorId !== task.ownerActorId) adminDenied("This Administration task belongs to another named actor.");
    this.assertInspection(task);
    return task;
  }
  private inventory(credential: CredentialAuthority, installationId: string, proposal?: AdministrationModelProposal): AdministrationInventory {
    const current = this.authority(credential, installationId, "ai.context.read"), target = current.installation.authorityTarget;
    const native = { actor_id: current.actorId, staff: 0 }, context = this.tenancy.context(native, false);
    let tenants = context.tenants.filter(tenant => tenant.role === "tenant-admin"), workspaces = context.workspaces.filter(workspace => workspace.role === "administrator" || tenants.some(tenant => tenant.id === workspace.tenantId));
    if (target.kind !== "platform") tenants = tenants.filter(tenant => tenant.id === target.tenantId);
    if (target.kind === "tenant") workspaces = workspaces.filter(workspace => workspace.tenantId === target.tenantId);
    if (target.kind === "workspace") workspaces = workspaces.filter(workspace => workspace.id === target.workspaceId);
    const tenantId = target.kind === "platform" ? undefined : target.tenantId, workspaceId = target.kind === "workspace" ? target.workspaceId : undefined;
    const initialAccounts = this.identity.accounts({ q: "", offset: 0 }, tenantId, workspaceId).accounts;
    const selectors = proposal?.intents.flatMap(intent => "account" in intent ? intent.account ? [intent.account] : [] : intent.kind === "onboard" ? [intent.username, intent.email].filter((value): value is string => !!value) : []) ?? [];
    const accounts = [...new Map([...initialAccounts, ...this.identity.accountCandidates(selectors, tenantId, workspaceId)].map(account => [account.actorId, account])).values()];
    const discovery = proposal?.intents.find(intent => intent.kind === "discover");
    const discoveryAccounts = discovery ? this.identity.accounts({ q: discovery.query ?? "", offset: 0 }, tenantId, workspaceId).accounts : undefined;
    return { accounts, discoveryAccounts, tenants: tenants.map(({ id, name }) => ({ id, name })), workspaces: workspaces.map(workspace => ({ id: workspace.id, tenantId: workspace.tenantId, name: workspace.name, mode: workspace.mode, airlines: workspace.airlines, stations: workspace.stations, ...(workspace.capabilities === undefined ? {} : { capabilities: workspace.capabilities }) })),
      environments: this.store.all("SELECT id,workspace_id AS workspaceId,current_run_id AS currentRunId,generation FROM synthetic_environments").filter(environment => workspaces.some(workspace => workspace.id === environment.workspaceId)).map(environment => ({ id: environment.id as string, workspaceId: environment.workspaceId as string, currentRunId: environment.currentRunId as string | null, generation: environment.generation as number,
        participations: this.store.all("SELECT actor_id AS actorId,version FROM environment_participations WHERE environment_id=?", environment.id).map(row => ({actorId:row.actorId as string,version:row.version as number})) })),
      permittedTools: adminConstraints(current.grant.domainConstraints).payload.tools.filter(tool => current.grant.permissions.includes(ADMINISTRATION_TOOL_PERMISSIONS[tool])),
    };
  }
  private captureFences(task: AdministrationRecord) {
    const targets = new Map<string, { kind: "tenant" | "workspace"; resourceId: string; epoch: number }>();
    const add = (kind: "tenant" | "workspace", id: string) => targets.set(`${kind}:${id}`, { kind, resourceId: id, epoch: nativeEpoch(this.store, task.ownerActorId, kind, id) });
    for (const step of task.steps) {
      const operation = step.operation;
      if ("tenant" in operation && "id" in operation.tenant) add("tenant", operation.tenant.id);
      if ((operation.tool === "admin.grant.assign" || operation.tool === "admin.grant.withdraw" || operation.tool === "admin.environment.participation" || operation.tool === "admin.environment.replace") && "id" in operation.workspace) {
        add("workspace", operation.workspace.id);
        add("tenant", this.tenancy.access(operation.workspace.id, { actor_id: task.ownerActorId, staff: 0 }, "admin").tenantId);
      }
    }
    return [...targets.values()];
  }
  private scope(task: AdministrationRecord, stage: "read" | "execute"): AgentTaskScope {
    return { scopeTypeId: "administration.workflow", scopeVersion: 1, payload: { workflowId: task.id, stage, steps: stage === "read" ? [] : task.steps, fences: stage === "read" ? [] : task.fences, readNativeDigest: task.readNativeDigest } };
  }
  private assertInspection(task: AdministrationRecord) {
    const target = task.authorityTarget, native = { actor_id: task.ownerActorId, staff: 0 };
    if (target.kind === "platform" && !this.operators.has(task.ownerActorId)) adminDenied();
    if (target.kind === "tenant") this.tenancy.requireAdmin(target.tenantId, task.ownerActorId);
    if (target.kind === "workspace") this.tenancy.access(target.workspaceId, native, "admin");
    for (const step of task.steps) {
      const operation = step.operation;
      if ("tenant" in operation) { const id = adminResource(task, operation.tenant, "tenant", true); if (id) this.tenancy.requireAdmin(id, task.ownerActorId); }
      if (operation.tool === "admin.grant.assign" || operation.tool === "admin.grant.withdraw" || operation.tool === "admin.environment.participation" || operation.tool === "admin.environment.replace") { const id = adminResource(task, operation.workspace, "workspace", true); if (id) this.tenancy.access(id, native, "admin"); }
    }
  }
  async catalog(credential: CredentialAuthority, target: AgentAuthorityTarget) {
    const catalog = this.authorization.catalog(credential, target);
    await this.platform.administrationForActor(credential.current().actor_id);
    credential.current();
    return { catalog, modelConfigured: this.model.configured };
  }
  async list(credential: CredentialAuthority) {
    const actorId = credential.current().actor_id;
    if (credential.reference.realm !== "product") adminDenied();
    await this.platform.administrationForActor(actorId);
    const tasks: AdministrationTask[] = [];
    for (const task of this.tasks.list(actorId)) {
      try { tasks.push(await this.view(credential, task.id)); }
      catch (error) { if (!(error instanceof HttpError) || ![403, 404].includes(error.status)) throw error; }
    }
    const currentTasks = tasks.filter(task => {
      try {
        const current = this.owner(credential, task.id);
        if (current.revision !== task.revision) return false;
        if (current.executionTaskId) {
          const execution = this.authorization.authorization(credential, current.executionTaskId);
          if (execution.authorizationState !== "active" || execution.mandate.state !== "active") return false;
        }
        return true;
      } catch (error) { if (!(error instanceof HttpError) || ![403, 404].includes(error.status)) throw error; return false; }
    });
    credential.current(); return { tasks: currentTasks };
  }
  async view(credential: CredentialAuthority, id: string): Promise<AdministrationTask> {
    const task = this.owner(credential, id);
    await this.platform.administrationForActor(task.ownerActorId);
    if (task.executionTaskId) {
      const execution = await this.shared.view(credential, task.executionTaskId);
      if (execution.mandate.state !== "active")
        adminDenied("The task mandate ended. Renew the shared task before inspecting its protected details.");
      return this.tasks.project(administrationRecord(this.store, this.tasks.getDraft(id), execution));
    }
    return this.tasks.project(this.owner(credential, id));
  }
  async recover(credential: CredentialAuthority, requestId: string) {
    const actorId = credential.current().actor_id;
    const row = this.store.get<{ task_id: string }>("SELECT workflow_id AS task_id FROM administration_plan_requests WHERE actor_id=? AND family='create' AND request_id=?", actorId, requestId);
    if (!row) throw new HttpError(404, "ADMIN_TASK_NOT_FOUND", "This original request has no saved task.");
    return this.view(credential, row.task_id);
  }
  private validatePreview(task: AdministrationRecord, inventory: AdministrationInventory) {
    if (task.steps.some(step => !inventory.permittedTools.includes(step.operation.tool))) adminDenied("This plan exceeds the explicit AI tool grant. No action was executed.");
    if (task.steps.filter(step => step.needsSecret).length > 2) throw new HttpError(400, "ADMIN_PLAN_TOO_LARGE", "Use at most two credential actions per task.");
    for (const fence of task.fences) if (nativeEpoch(this.store, task.ownerActorId, fence.kind, fence.resourceId) !== fence.epoch) adminDenied("Native authority changed while the task was being planned.");
  }
  async create(credential: CredentialAuthority, raw: unknown, revalidate: () => Promise<void>) {
    const input = administrationTaskCreateSchema.parse(raw); rejectCredentialText(input.goal);
    const current = this.authority(credential, input.installationId, "ai.tasks.create");
    const prior = this.tasks.prior(current.actorId, "create", input); if (prior) return this.view(credential, prior);
    if (!this.model.configured) throw new HttpError(503, "ADMIN_MODEL_UNCONFIGURED", "Configure OpenRouter before requesting an Administration plan.");
    if (this.modelCalls >= 2 || this.tasks.list(current.actorId).filter(task => !["completed", "blocked", "stopped"].includes(task.status)).length >= 3)
      throw new HttpError(429, "ADMIN_TASK_LIMIT", "Finish or stop a pending task before starting another.");
    const inventory = this.inventory(credential, input.installationId), now = new Date(this.now()).toISOString();
    let task = this.store.transaction(() => {
      let record = this.tasks.save({ contractVersion: 1, id: randomUUID(), ownerActorId: current.actorId, installationId: current.installation.id, authorityTarget: current.installation.authorityTarget,
        agentActorId: current.installation.agentActorId, goal: input.goal, revision: 1, status: "planning", steps: [], planDigest: null, question: null, receipts: [], discovery: [], problem: null, createdAt: now, updatedAt: now, fences: [], createdAuthorityFences: [], readNativeDigest: nativeDirectoryDigest(this.store, current.actorId) }, true);
      const admitted = this.authorization.createAuthorization(credential, { contractVersion: 1, requestId: randomUUID(), installationId: record.installationId, authorityTarget: record.authorityTarget, scope: this.scope(record, "read"), mode: "investigate", allowedEffects: [], durationSeconds: 600 });
      record = this.tasks.save({ ...record, readAuthorizationId: admitted.id }); this.tasks.remember(current.actorId, "create", input, record.id); return record;
    });
    this.modelCalls++;
    try {
      const reference = this.authorization.authorizeTask(task.readAuthorizationId!);
      await revalidate();
      const proposal = await this.authorization.readDelegated(reference, "ai.admin.read", async () => {
        const result = await this.model.propose(input.goal, { ...inventory, tenants: inventory.tenants.slice(0, 8), workspaces: inventory.workspaces.slice(0, 8) }); await revalidate(); return result;
      });
      task = this.store.transaction(() => {
        const original = this.tasks.get(task.id);
        if (original.status !== "planning") throw new HttpError(409, "ADMIN_TASK_CHANGED", "This task ended while planning.");
        const planned = resolveAdministrationPlan({ ...original, proposal }, this.inventory(credential, input.installationId, proposal));
        this.validatePreview(planned, inventory); return this.tasks.save({ ...planned, fences: this.captureFences(planned) });
      });
    } catch (error) {
      const latest = this.tasks.get(task.id);
      if (latest.status === "planning") this.tasks.save({ ...latest, status: "blocked", problem: error instanceof HttpError ? error.message : "Planning could not be confirmed. No configuration changed." });
      throw error;
    } finally { this.modelCalls--; }
    if (task.steps.length) await this.prepareRuntime(credential, task.id, input.requestId);
    return this.view(credential, task.id);
  }
  async answer(credential: CredentialAuthority, id: string, raw: unknown) {
    const input = administrationTaskAnswerSchema.parse(raw); rejectCredentialText(input.answer);
    const task = this.owner(credential, id, "ai.tasks.create");
    const prior = this.tasks.prior(task.ownerActorId, `answer:${id}`, input); if (prior) return this.view(credential, prior);
    this.tasks.revision(task, input.expectedRevision);
    if (task.status !== "needs-input" || task.question?.id !== input.questionId) throw new HttpError(409, "ADMIN_QUESTION_CHANGED", "Reply to the current agent question.");
    const reference = this.authorization.authorizeTask(task.readAuthorizationId!);
    await this.authorization.readDelegated(reference, "ai.admin.read", () => this.platform.administrationForActor(task.ownerActorId));
    this.store.transaction(() => {
      const current = this.owner(credential, id, "ai.tasks.create"); this.tasks.revision(current, input.expectedRevision);
      const proposal = administrationModelProposalSchema.parse(answerAdministrationQuestion(current, input.answer).proposal);
      const inventory = this.inventory(credential, task.installationId, proposal), planned = resolveAdministrationPlan({ ...current, proposal }, inventory);
      this.validatePreview(planned, inventory); this.tasks.save({ ...planned, fences: this.captureFences(planned) }); this.tasks.remember(task.ownerActorId, `answer:${id}`, input, id);
    });
    if (this.tasks.get(id).steps.length) await this.prepareRuntime(credential, id, input.requestId);
    return this.view(credential, id);
  }
  private get shared() {
    if (!this.runtime) throw new HttpError(503, "ADMIN_RUNTIME_UNAVAILABLE", "The shared Administration runtime is unavailable.");
    return this.runtime;
  }
  /** Wait for common journal changes; this facade never dispatches or recovers an effect. */
  private waitForRuntime(id: string, ready: (view: AgentTaskView) => boolean) {
    return new Promise<AgentTaskView>((resolve, reject) => {
      let finished = false;
      const end = (view?: AgentTaskView, error?: unknown) => {
        if (finished) return; finished = true; clearTimeout(timer); remove();
        if (error) reject(error); else resolve(view!);
      };
      const check = () => { try { const view = this.shared.repository.get(id).view; if (ready(view)) end(view); } catch (error) { end(undefined, error); } };
      const remove = this.store.onCommit(() => queueMicrotask(check));
      const timer = setTimeout(() => end(undefined, new HttpError(503, "ADMIN_REPLY_PENDING", "The task update is still pending. Recover its original status before continuing.")), 30_000);
      timer.unref(); check();
    });
  }
  private async prepareRuntime(credential: CredentialAuthority, id: string, requestId: string) {
    let task = this.owner(credential, id);
    if (task.executionTaskId) return;
    const execution = await this.shared.create(credential, { contractVersion: 1, requestId, installationId: task.installationId,
      authorityTarget: task.authorityTarget, profileId: "administration.v1", scope: this.scope(task, "execute"), goal: task.goal,
      recipeId: ADMINISTRATION_RECIPE_ID, recipeVersion: 1, recipeInput: { workflowId: task.id, planDigest: task.planDigest },
      mode: "resolve", mandate: { durationSeconds: 600, allowedEffects: [...new Set(task.steps.map(step => step.operation.tool))] } });
    this.store.transaction(() => {
      const current = this.owner(credential, id);
      if (current.executionTaskId && current.executionTaskId !== execution.taskId) adminDenied("This workflow already has an original execution.");
      task = this.tasks.save({ ...current, executionTaskId: execution.taskId, executionMandateId: execution.mandate.id });
    });
    const prepared = await this.waitForRuntime(execution.taskId, view => !["queued", "running"].includes(view.status));
    if (prepared.status !== "waiting_approval") adminDenied("The exact plan could not be prepared. No configuration changed.");
  }
  async approve(credential: CredentialAuthority, id: string, raw: unknown) {
    const input = administrationTaskApproveSchema.parse(raw), task = this.owner(credential, id, "ai.tasks.approve");
    this.authority(credential, task.installationId, "ai.tasks.review");
    if (!task.executionTaskId || task.planDigest !== input.planDigest) throw new HttpError(409, "ADMIN_PLAN_CHANGED", "Approve the exact current plan.");
    const execution = await this.shared.view(credential, task.executionTaskId);
    if (execution.mandate.state !== "active") adminDenied("The current plan mandate is inactive.");
    const plan = execution.plans.find(plan => plan.mandateId === execution.mandate.id && plan.mandateRevision === execution.mandate.revision
      && plan.generation === execution.generation && plan.recipeInputRevision === execution.recipeInputRevision);
    const proposal = plan && execution.proposals.find(proposal => proposal.id === plan.proposalIds[0]);
    if (!plan || !proposal) throw new HttpError(409, "ADMIN_PLAN_CHANGED", "The exact shared plan is unavailable.");
    await this.shared.decision(credential, execution.taskId, { contractVersion: 1, requestId: input.requestId,
      expectedRevision: input.expectedRevision - this.tasks.getDraft(id).revision, proposalId: proposal.id,
      proposalRevision: proposal.revision, proposalDigest: proposal.digest, mandateId: execution.mandate.id,
      mandateRevision: execution.mandate.revision, planDigest: plan.digest, decision: "approve" });
    return this.view(credential, id);
  }
  async execute(credential: CredentialAuthority, id: string, raw: unknown) {
    const input = administrationTaskExecuteSchema.parse(raw), task = this.owner(credential, id);
    if (task.status === "completed") return this.view(credential, id);
    this.tasks.revision(task, input.expectedRevision);
    if (task.planDigest !== input.planDigest || !task.executionTaskId || !["ready", "needs-secret"].includes(task.status))
      throw new HttpError(409, "ADMIN_TASK_NOT_READY", "Review and approve the exact current task before execution.");
    const execution = await this.shared.view(credential, task.executionTaskId);
    if (execution.mandate.state !== "active") adminDenied("The current approved mandate is inactive.");
    const plan = execution.plans.find(plan => plan.mandateId === execution.mandate.id && plan.mandateRevision === execution.mandate.revision
      && plan.generation === execution.generation && plan.recipeInputRevision === execution.recipeInputRevision && plan.state === "approved");
    if (!plan) adminDenied("The exact compound approval is unavailable.");
    const inputs = input.secrets.map(secret => {
      const proposal = execution.proposals.find(proposal => plan.proposalIds.includes(proposal.id) && proposal.stepId === secret.stepId && proposal.state === "approved");
      if (!proposal) throw new HttpError(400, "ADMIN_SECRET_INVALID", "Supply a secure input only for its exact pending credential step.");
      return { proposalId: proposal.id, proposalDigest: proposal.digest, inputTypeId: "administration.password", inputVersion: 1, payload: { password: secret.password } };
    });
    await this.shared.executeApproved(credential, execution.taskId, { contractVersion: 1, requestId: randomUUID(),
      expectedRevision: execution.revision, generation: execution.generation, mandateId: execution.mandate.id,
      mandateRevision: execution.mandate.revision, planDigest: plan.digest, inputs });
    const settled = await this.waitForRuntime(execution.taskId, view => !["queued", "running"].includes(view.status));
    if (["suspended", "reconciling", "failed", "canceled"].includes(settled.status)) adminDenied("Execution ended. Recover the original task to inspect its committed receipts.");
    return this.view(credential, id);
  }
  async stop(credential: CredentialAuthority, id: string, raw: unknown) {
    const input = administrationTaskStopSchema.parse(raw), actor = credential.current();
    if (credential.reference.realm !== "product") adminDenied();
    const task = this.tasks.get(id); if (task.ownerActorId !== actor.actor_id) adminDenied();
    this.assertInspection(task);
    if (task.executionTaskId) {
      await this.shared.control(credential, task.executionTaskId, { contractVersion: 1, requestId: input.requestId,
        expectedRevision: input.expectedRevision - this.tasks.getDraft(id).revision, action: "cancel" });
    } else {
      const prior = this.tasks.prior(actor.actor_id, `stop:${id}`, input); if (prior) return { id, status: "stopped" as const };
      this.tasks.revision(task, input.expectedRevision);
      this.store.transaction(() => {
        if (task.readAuthorizationId) {
          const current = this.authorization.controlSnapshot(task.readAuthorizationId);
          this.authorization.stopAuthorization(credential, current.id, { contractVersion: 1, requestId: input.requestId, expectedRevision: current.revision });
        }
        this.tasks.save({ ...task, status: "stopped", question: null, pendingField: undefined, problem: "The owner stopped planning." });
        this.tasks.remember(actor.actor_id, `stop:${id}`, input, id);
      });
    }
    return { id, status: "stopped" as const };
  }
}
