import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
  agentTaskCreateSchema, agentTaskReviewSubmitSchema, agentTaskDecisionSubmitSchema, agentTaskInputSubmitSchema,
  agentTaskControlSchema, agentTaskViewSchema, agentTypedValueSchema, canonicalAgentTaskRequest,
  agentTaskExecuteSchema, type AgentOriginalPublicationWitness,
  type AgentTaskView, type AgentTaskCreate, type AgentTaskMutationAck, type AgentAuthorityTarget,
  type AgentTaskAction, type AgentTaskProposal, type AgentExecutionPermission,
} from "@airline/contracts";
import { canonical, digest, HttpError } from "../auth.js";
import type { CredentialAuthority } from "../credential-authority.js";
import type { Store } from "../store.js";
import type { AgentAuthorization } from "./authorization.js";
import { AgentRepository, type AgentTaskRecord, type AgentTaskLease, type RequestRow } from "./repository.js";
import { awaitAgentWork, invokeAgentSync, scriptedAgentExecutor, type AgentExecutorAdapter, type AgentRecipe, type AgentRecipeContext, type AgentRecipeNext, type AgentRuntimeDomain, type TaskPayload } from "./runtime-types.js";

const terminal = (status: AgentTaskView["status"]) => ["completed", "partial", "failed", "canceled"].includes(status);
function stale(message = "The exact task intent changed. Refresh its current view."): never { throw new HttpError(409, "TASK_INTENT_STALE", message); }
function denied(): never { throw new HttpError(403, "AGENT_AUTHORITY_DENIED", "Current named task authority is required."); }
const instant = (milliseconds: number) => new Date(milliseconds).toISOString();

/** The shared owner of task admission, exact approvals, local dispatch and recovery. */
export class AgentApplication {
  readonly repository: AgentRepository;
  private readonly recipes = new Map<string, { domain: AgentRuntimeDomain; recipe: AgentRecipe; fingerprint: string }>();
  private readonly running = new Map<string, { promise: Promise<void>; generation: number; controller: AbortController }>();
  private readonly owner = randomUUID();
  private readonly originalPublicationKey = randomBytes(32);
  private readonly secureInputs = new Map<string, { generation: number; proposalDigest: string; payload: TaskPayload }>();
  private closed = false;
  private scheduled = false;
  private readonly removeListener: () => void;
  private readonly timer: NodeJS.Timeout;
  constructor(readonly store: Store, readonly authorization: AgentAuthorization, domains: readonly AgentRuntimeDomain[],
    private readonly now: () => number, private readonly adapter: AgentExecutorAdapter = scriptedAgentExecutor) {
    for (const domain of domains) {
      if (domain.initialize) invokeAgentSync(domain.initialize, store);
      for (const recipe of domain.recipes) {
        const key = `${domain.profile.descriptor.profileId}:${recipe.id}:${recipe.version}`;
        if (this.recipes.has(key)) throw new Error("Duplicate compiled agent recipe.");
        const fingerprint = digest(canonical({ profile: domain.profile.descriptor, recipe: { id: recipe.id, version: recipe.version,
          scopeTypeId: recipe.scopeTypeId, scopeVersion: recipe.scopeVersion, dispatchMode: recipe.dispatchMode ?? "automatic",
          tools: recipe.tools.map(tool => ({ id: tool.id, version: tool.version, effect: tool.effect, permission: tool.permission, secureInput: tool.secureInput ? { typeId: tool.secureInput.typeId, version: tool.secureInput.version } : null })) }, executor: { id: adapter.id, version: adapter.version } }));
        this.recipes.set(key, { domain, recipe, fingerprint });
      }
    }
    this.repository = new AgentRepository(store, now);
    this.recoverStartup();
    this.removeListener = store.onCommit(() => { this.cancelEndedAttempts(); this.schedule(); });
    this.timer = setInterval(() => { this.cancelEndedAttempts(); this.schedule(); }, 1000); this.timer.unref();
    this.schedule();
  }
  private registered(task: Pick<AgentTaskView, "profileId" | "recipeId" | "recipeVersion">) {
    const registered = this.recipes.get(`${task.profileId}:${task.recipeId}:${task.recipeVersion}`);
    if (!registered) throw new HttpError(409, "TASK_RUNTIME_UNAVAILABLE", "This task's compiled runtime is unavailable.");
    return registered;
  }
  private human(credential: CredentialAuthority) { if (credential.reference.realm !== "product") denied(); return credential.current().actor_id; }
  private owned(credential: CredentialAuthority, taskId: string) { const record = this.repository.get(taskId); if (record.view.ownerActorId !== this.human(credential)) denied(); return record; }
  private ack(record: AgentTaskRecord, outcomeId: string | null = null): AgentTaskMutationAck {
    return { contractVersion: 1, taskId: record.view.taskId, revision: record.view.revision, generation: record.view.generation, status: record.view.status, outcomeId };
  }
  private request(credential: CredentialAuthority, target: AgentAuthorityTarget, family: string, path: string, input: { requestId: string }) {
    const requestDigest = digest(canonicalAgentTaskRequest("POST", path, input));
    const actorId = this.human(credential), prior = this.repository.request(actorId, target, family, input.requestId, requestDigest);
    if (prior && prior.state !== "admitted") throw new HttpError(409, family === "task.create" ? "CREATION_FENCED" : "REQUEST_FENCED", "This original request was fenced and cannot be admitted.");
    return { actorId, requestDigest, prior };
  }
  private priorAck(credential: CredentialAuthority, prior: RequestRow) {
    if (!prior.task_id || !prior.outcome) stale();
    this.owned(credential, prior.task_id);
    this.authorization.authorization(credential, prior.task_id);
    return JSON.parse(prior.outcome) as AgentTaskMutationAck;
  }
  private remember(record: AgentTaskRecord, actorId: string, family: string, requestId: string, requestDigest: string, outcomeId: string | null = null) {
    const ack = this.ack(record, outcomeId); this.repository.remember(actorId, record.view.authorityTarget, family, requestId, requestDigest, ack);
    this.repository.wake(record); return ack;
  }
  private async context(record: AgentTaskRecord, permission?: AgentExecutionPermission, signal?: AbortSignal): Promise<AgentRecipeContext> {
    const { recipe, fingerprint } = this.registered(record.view);
    if (fingerprint !== record.runtimeFingerprint) stale("The compiled runtime changed. This task requires explicit recovery.");
    const authorization = this.authorization.controlSnapshot(record.view.taskId);
    const base = { task: structuredClone(record.view), reference: record.reference, authorization, ...(signal ? { signal } : {}) };
    const observation = await this.authorization.readDelegated(record.reference, permission ?? recipe.readPermission, async () => {
      await awaitAgentWork(recipe.revalidate(base), signal); return awaitAgentWork(recipe.inspect(base), signal);
    });
    return { ...base, observation };
  }
  async resolveScope(credential: CredentialAuthority, input: { profileId: string; authorityTarget: AgentAuthorityTarget; payload: TaskPayload }) {
    this.human(credential);
    const entry = [...this.recipes.values()].find(value => value.domain.profile.descriptor.profileId === input.profileId);
    if (!entry?.domain.resolveScope) throw new HttpError(404, "AGENT_SCOPE_UNAVAILABLE", "This scope resolver is unavailable.");
    const catalog = this.authorization.catalog(credential, input.authorityTarget);
    const installation = catalog.installations.find(value => value.profileId === input.profileId && value.enabled); if (!installation) denied();
    const captured = this.authorization.admitScope(credential, installation.id, entry.recipe.readPermission);
    const scope = await entry.domain.resolveScope(credential, input.payload); credential.current();
    if (canonical(captured) !== canonical(this.authorization.admitScope(credential, installation.id, entry.recipe.readPermission))) stale("Scope authority changed during resolution.");
    return { scope: this.authorization.admitResolvedScope(credential, installation.id, entry.recipe.readPermission, scope) };
  }
  async create(credential: CredentialAuthority, value: unknown) {
    const input = agentTaskCreateSchema.parse(value), registered = this.registered(input);
    if (input.scope.scopeTypeId !== registered.recipe.scopeTypeId || input.scope.scopeVersion !== registered.recipe.scopeVersion) stale("Use the exact registered recipe scope.");
    const recipeInput = registered.recipe.inputSchema.parse(input.recipeInput);
    invokeAgentSync(registered.recipe.validateInput, recipeInput, input.mode, input.mandate.allowedEffects);
    const request = this.request(credential, input.authorityTarget, "task.create", "/api/v1/app/agent-tasks", input);
    if (request.prior) return this.view(credential, request.prior.task_id!);
    const record = this.store.transaction(() => {
      const repeated = this.request(credential, input.authorityTarget, "task.create", "/api/v1/app/agent-tasks", input);
      if (repeated.prior) return this.repository.get(repeated.prior.task_id!);
      const active = this.repository.all().filter(record => !terminal(record.view.status));
      if (active.filter(record => record.view.ownerActorId === request.actorId).length >= 5
        || active.filter(record => canonical(record.view.authorityTarget) === canonical(input.authorityTarget)).length >= 20)
        throw new HttpError(429, "TASK_ADMISSION_LIMIT", "Finish or cancel an active task before creating another.");
      const installation = this.authorization.catalog(credential, input.authorityTarget).installations.find(item => item.id === input.installationId);
      if (!installation || installation.profileId !== input.profileId) denied();
      const authorization = this.authorization.createAuthorization(credential, { contractVersion: 1, requestId: input.requestId,
        installationId: input.installationId, authorityTarget: input.authorityTarget, scope: input.scope,
        mode: input.mode, durationSeconds: input.mandate.durationSeconds, allowedEffects: input.mandate.allowedEffects });
      const view: AgentTaskView = { contractVersion: 1, taskId: authorization.id, authorityTarget: authorization.authorityTarget,
        installationId: authorization.installationId, profileId: authorization.profileId, profileVersion: authorization.profileVersion,
        recipeId: input.recipeId, recipeVersion: input.recipeVersion, scope: authorization.scope, recipeInput, recipeInputRevision: 1,
        createdByActorId: request.actorId, ownerActorId: request.actorId, agentActorId: authorization.agentActorId, goal: input.goal,
        mode: input.mode, mandate: authorization.mandate, revision: 1, generation: authorization.generation, status: "queued",
        stopRequested: false, requestedTerminalStatus: null, disposition: null, attentionReason: null,
        reviewRequests: [], reviews: [], inputRequests: [], proposals: [], plans: [], decisions: [], actions: [], artifacts: [], completionCriteria: [],
        allowedActions: [], createdAt: authorization.createdAt, updatedAt: authorization.updatedAt, viewId: "0".repeat(64) };
      const record = this.repository.save({ view, reference: this.authorization.authorizeTask(authorization.id), runtimeFingerprint: registered.fingerprint, lease: null, readCount: 0, stepCount: 0, dispatchRequested: false, journalMismatch: false }, true);
      this.repository.activity(record, "task.created", "human", request.actorId);
      this.remember(record, request.actorId, "task.create", input.requestId, request.requestDigest); return record;
    });
    return this.view(credential, record.view.taskId);
  }
  async view(credential: CredentialAuthority, taskId: string) {
    const record = this.owned(credential, taskId), authorization = this.authorization.authorization(credential, taskId);
    const { recipe } = this.registered(record.view);
    // Current native read policy and rollout apply even to retained terminal facts.
    await recipe.revalidate({ task: record.view, reference: record.reference, authorization });
    const currentAuthorization = this.authorization.authorization(credential, taskId); credential.current();
    const latest = this.repository.get(taskId);
    if (latest.view.generation !== record.view.generation || latest.view.recipeInputRevision !== record.view.recipeInputRevision)
      throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Task authority changed during this read. Refresh the current view.");
    return this.currentView(credential, latest, currentAuthorization);
  }
  private currentView(credential: CredentialAuthority, record: AgentTaskRecord, currentAuthorization: ReturnType<AgentAuthorization["authorization"]>) {
    const taskId = record.view.taskId, { recipe } = this.registered(record.view);
    const active = currentAuthorization.authorizationState === "active" && currentAuthorization.mandate.state === "active";
    const view = structuredClone(record.view); view.mandate = currentAuthorization.mandate;
    if (view.status === "reconciling") {
      view.disposition = "needs_human"; view.artifacts = []; view.completionCriteria = [];
    }
    if (!active) {
      if (!view.stopRequested && !terminal(view.status) && view.status !== "reconciling") view.status = "suspended";
      if (view.status !== "reconciling") view.attentionReason = "The task mandate ended or changed. Renew explicit authority before continuing.";
      view.recipeInput = {}; view.goal = "Task authority requires renewal"; view.reviewRequests = []; view.reviews = []; view.inputRequests = [];
      view.proposals = []; view.plans = []; view.decisions = []; view.actions = []; view.artifacts = []; view.completionCriteria = [];
    }
    const permissions = this.authorization.taskPermissions(credential, taskId);
    view.allowedActions = terminal(view.status) ? [] : view.status === "reconciling" ? ["cancel"] : ["cancel", ...(view.status !== "suspended" ? ["pause"] : active ? ["resume"] : []), "renew",
      ...(active && permissions.includes("ai.tasks.review") && view.reviewRequests.length ? ["review"] : []),
      ...(active && permissions.includes("ai.tasks.approve") && view.proposals.some(item => item.state === "prepared") ? ["approve", "reject"] : []),
      ...(active && recipe.dispatchMode === "explicit" && view.proposals.some(item => item.state === "approved") ? ["execute"] : []),
      ...(active && view.inputRequests.length ? ["input"] : [])] as AgentTaskView["allowedActions"];
    view.viewId = digest(canonical({ ...view, viewId: undefined })); return agentTaskViewSchema.parse(view);
  }
  async list(credential: CredentialAuthority, target: AgentAuthorityTarget) {
    this.authorization.catalog(credential, target);
    const views: AgentTaskView[] = [];
    for (const record of this.repository.list(this.human(credential), target)) {
      try { views.push(await this.view(credential, record.view.taskId)); } catch (error) { if (!(error instanceof HttpError) || ![403, 404, 409].includes(error.status)) throw error; }
    }
    const currentViews = views.flatMap(view => {
      try {
        const current = this.authorization.authorization(credential, view.taskId), latest = this.owned(credential, view.taskId);
        if (current.generation !== view.generation || latest.view.recipeInputRevision !== view.recipeInputRevision) return [];
        return [this.currentView(credential, latest, current)];
      } catch (error) { if (!(error instanceof HttpError) || ![403, 404, 409].includes(error.status)) throw error; return []; }
    });
    credential.current(); return { tasks: currentViews, nextCursor: null, viewId: digest(canonical(currentViews.map(view => view.viewId))) };
  }
  async review(credential: CredentialAuthority, taskId: string, value: unknown) {
    const input = agentTaskReviewSubmitSchema.parse(value), record = this.owned(credential, taskId);
    const request = this.request(credential, record.view.authorityTarget, "task.review", `/api/v1/app/agent-tasks/${taskId}/reviews`, input);
    if (request.prior) return this.priorAck(credential, request.prior);
    this.repository.expected(record, input.expectedRevision);
    const context = await this.context(record, "ai.tasks.review"), { recipe } = this.registered(record.view);
    const pending = record.view.reviewRequests.find(item => item.id === input.reviewRequestId);
    if (!pending || terminal(record.view.status) || pending.reviewTypeId !== input.reviewTypeId || pending.reviewVersion !== input.reviewVersion
      || pending.generation !== record.view.generation || Date.parse(pending.expiresAt) <= this.now() || !recipe.review) stale();
    const reviewed = invokeAgentSync(recipe.review, context, pending, input.payload);
    return this.store.transaction(() => {
      credential.current(); const current = this.owned(credential, taskId);
      const recheck = this.request(credential, current.view.authorityTarget, "task.review", `/api/v1/app/agent-tasks/${taskId}/reviews`, input);
      if (recheck.prior) return this.priorAck(credential, recheck.prior);
      this.repository.expected(current, input.expectedRevision); this.authorization.authorizeTask(taskId);
      const id = randomUUID(); const updated = this.repository.save({ ...current, view: { ...current.view, status: "queued", reviewRequests: current.view.reviewRequests.filter(item => item.id !== pending.id),
        reviews: [...current.view.reviews, { id, requestId: input.requestId, reviewRequestId: pending.id, taskId, reviewerActorId: request.actorId,
          reviewTypeId: pending.reviewTypeId, reviewVersion: pending.reviewVersion, payload: reviewed, dependenciesDigest: pending.dependenciesDigest,
          generation: current.view.generation, createdAt: instant(this.now()), expiresAt: pending.expiresAt, state: "active", consumedActionId: null }] } });
      this.repository.activity(updated, "review.recorded", "human", request.actorId, [id]);
      return this.remember(updated, request.actorId, "task.review", input.requestId, request.requestDigest, id);
    });
  }
  async decision(credential: CredentialAuthority, taskId: string, value: unknown) {
    const input = agentTaskDecisionSubmitSchema.parse(value), record = this.owned(credential, taskId);
    const request = this.request(credential, record.view.authorityTarget, "task.decision", `/api/v1/app/agent-tasks/${taskId}/decisions`, input);
    if (request.prior) return this.priorAck(credential, request.prior);
    this.repository.expected(record, input.expectedRevision);
    const context = await this.context(record, "ai.tasks.approve"), proposal = record.view.proposals.find(item => item.id === input.proposalId);
    if (!proposal || proposal.state !== "prepared" || proposal.revision !== input.proposalRevision || proposal.digest !== input.proposalDigest
      || proposal.mandateId !== input.mandateId || proposal.mandateRevision !== input.mandateRevision || terminal(record.view.status)) stale();
    this.exactProposal(context, proposal);
    const plan = proposal.planId ? record.view.plans.find(item => item.id === proposal.planId) : undefined;
    const selected = plan ? plan.proposalIds.map(id => record.view.proposals.find(item => item.id === id)!) : [proposal];
    if (plan && (input.planDigest !== plan.digest || plan.state !== "prepared" || selected[0]?.id !== proposal.id || selected.some(item => !item || item.state !== "prepared"))) stale("Approve the exact entire ordered plan.");
    for (const step of selected) this.exactProposal(context, step);
    return this.store.transaction(() => {
      credential.current(); const current = this.owned(credential, taskId);
      const recheck = this.request(credential, current.view.authorityTarget, "task.decision", `/api/v1/app/agent-tasks/${taskId}/decisions`, input);
      if (recheck.prior) return this.priorAck(credential, recheck.prior);
      this.repository.expected(current, input.expectedRevision); this.authorization.authorizeTask(taskId);
      const decisions = selected.map(step => ({ id: randomUUID(), taskId, proposalId: step.id, proposalRevision: step.revision, proposalDigest: step.digest,
        mandateId: step.mandateId, mandateRevision: step.mandateRevision, approverActorId: request.actorId, decision: input.decision,
        createdAt: instant(this.now()), expiresAt: step.expiresAt, state: "active" as const, actionId: null }));
      const explicit = this.registered(current.view).recipe.dispatchMode === "explicit" && input.decision === "approve";
      const updated = this.repository.save({ ...current, dispatchRequested: !explicit, view: { ...current.view, status: explicit ? "waiting_input" : "queued",
        attentionReason: explicit ? "The exact plan is approved. Execute it explicitly with any required secure inputs." : null,
        proposals: current.view.proposals.map(item => selected.some(step => step.id === item.id) ? { ...item, state: input.decision === "approve" ? "approved" : "rejected" } : item),
        plans: current.view.plans.map(item => item.id === plan?.id ? { ...item, state: input.decision === "approve" ? "approved" : "rejected" } : item),
        decisions: [...current.view.decisions, ...decisions] } });
      this.repository.activity(updated, `proposal.${input.decision === "approve" ? "approved" : "rejected"}`, "human", request.actorId, [proposal.id, decisions[0]!.id]);
      return this.remember(updated, request.actorId, "task.decision", input.requestId, request.requestDigest, decisions[0]!.id);
    });
  }
  private exactProposal(context: AgentRecipeContext, proposal: AgentTaskProposal) {
    const { recipe } = this.registered(context.task);
    const { digest: _digest, ...original } = proposal;
    if (!["prepared", "approved"].includes(proposal.state) || proposal.generation !== context.task.generation
      || proposal.mandateId !== context.task.mandate.id || proposal.mandateRevision !== context.task.mandate.revision
      || Date.parse(proposal.expiresAt) <= this.now() || proposal.recipeInputRevision !== context.task.recipeInputRevision
      || proposal.recipeInputDigest !== digest(canonical(context.task.recipeInput))
      || proposal.digest !== digest(canonical({ ...original, state: "prepared" }))) stale("The approved dependencies changed. Prepare a fresh proposal.");
    if (proposal.planId) {
      const plan = context.task.plans.find(item => item.id === proposal.planId);
      if (!plan || !["prepared", "approved"].includes(plan.state) || !plan.proposalIds.includes(proposal.id)
        || plan.digest !== this.planDigest(context.task, plan) || !recipe.validateProposal) stale("The exact compound plan cannot be validated.");
      invokeAgentSync(recipe.validateProposal, context, proposal); return;
    }
    const next = invokeAgentSync(recipe.next, context);
    if (next.kind !== "proposal"
      || next.toolId !== proposal.toolId || next.toolVersion !== proposal.toolVersion || canonical(next.input) !== canonical(proposal.input)
      || next.dependenciesDigest !== proposal.dependenciesDigest || canonical(next.presentation) !== canonical(proposal.presentation)
      || (next.reviewId ?? null) !== proposal.reviewId) stale("The approved dependencies changed. Prepare a fresh proposal.");
  }
  private planDigest(view: AgentTaskView, plan: AgentTaskView["plans"][number]) {
    const { digest: _digest, state: _state, ...sealed } = plan;
    return digest(canonical({ ...sealed, proposals: plan.proposalIds.map(id => { const proposal = view.proposals.find(item => item.id === id); if (!proposal) stale(); const { state: _state, ...exact } = proposal; return exact; }) }));
  }
  private invalidate(record: AgentTaskRecord) {
    return { ...record.view, reviewRequests: [], inputRequests: [], proposals: record.view.proposals.map(item => ["prepared", "approved"].includes(item.state) ? { ...item, state: "invalidated" as const } : item),
      plans: record.view.plans.map(item => ["prepared", "approved"].includes(item.state) ? { ...item, state: "invalidated" as const } : item),
      reviews: record.view.reviews.map(item => item.state === "active" ? { ...item, state: "invalidated" as const } : item),
      decisions: record.view.decisions.map(item => item.state === "active" ? { ...item, state: "invalidated" as const } : item) };
  }
  private renew(credential: CredentialAuthority, record: AgentTaskRecord, requestId: string, input: TaskPayload, mode: AgentTaskCreate["mode"], allowedEffects: string[], durationSeconds: number) {
    const { recipe, fingerprint } = this.registered(record.view), parsed = recipe.controlInputSchema.parse(input); invokeAgentSync(recipe.validateInput, parsed, mode, allowedEffects);
    const old = this.authorization.controlSnapshot(record.view.taskId), authorization = this.authorization.renewAuthorization(credential, record.view.taskId,
      { contractVersion: 1, requestId, expectedRevision: old.revision, mode, durationSeconds, allowedEffects });
    if (record.lease) this.store.run("UPDATE agent_attempts SET status='abandoned' WHERE id=?", record.lease.attemptId);
    this.clearSecureInputs(record.view.taskId);
    return this.repository.save({ ...record, reference: this.authorization.authorizeTask(record.view.taskId), runtimeFingerprint: fingerprint, lease: null, dispatchRequested: false,
      view: { ...this.invalidate(record), recipeInput: parsed, recipeInputRevision: record.view.recipeInputRevision + 1, mode,
        generation: authorization.generation, mandate: authorization.mandate, status: "queued", stopRequested: false, requestedTerminalStatus: null, attentionReason: null } });
  }
  async input(credential: CredentialAuthority, taskId: string, value: unknown) {
    const input = agentTaskInputSubmitSchema.parse(value), record = this.owned(credential, taskId), request = this.request(credential, record.view.authorityTarget, "task.input", `/api/v1/app/agent-tasks/${taskId}/inputs`, input);
    if (request.prior) return this.priorAck(credential, request.prior);
    this.repository.expected(record, input.expectedRevision); const context = await this.context(record, "ai.tasks.delegate"), { recipe } = this.registered(record.view);
    const pending = record.view.inputRequests.find(item => item.id === input.inputRequestId);
    if (!pending || terminal(record.view.status) || pending.inputTypeId !== input.inputTypeId || pending.inputVersion !== input.inputVersion
      || pending.generation !== record.view.generation || Date.parse(pending.expiresAt) <= this.now() || !recipe.input) stale();
    const replacement = invokeAgentSync(recipe.input, context, pending, input.payload), selection = recipe.mandateForInput ? invokeAgentSync(recipe.mandateForInput, replacement, record.view) : { mode: record.view.mode, allowedEffects: record.view.mandate.allowedEffects };
    if (selection.allowedEffects.some(effect => !record.view.mandate.allowedEffects.includes(effect))) stale("Typed input cannot extend its mandate.");
    const duration = Math.floor((Date.parse(record.view.mandate.expiresAt) - this.now()) / 1000); if (duration < 1) stale();
    return this.store.transaction(() => { credential.current(); const current = this.owned(credential, taskId);
      const recheck = this.request(credential, current.view.authorityTarget, "task.input", `/api/v1/app/agent-tasks/${taskId}/inputs`, input); if (recheck.prior) return this.priorAck(credential, recheck.prior);
      this.repository.expected(current, input.expectedRevision);
      const updated = this.renew(credential, current, input.requestId, replacement, selection.mode, selection.allowedEffects, duration);
      this.repository.activity(updated, "input.accepted", "human", request.actorId, [pending.id]); return this.remember(updated, request.actorId, "task.input", input.requestId, request.requestDigest, pending.id);
    });
  }
  async control(credential: CredentialAuthority, taskId: string, value: unknown) {
    const input = agentTaskControlSchema.parse(value), record = this.owned(credential, taskId), request = this.request(credential, record.view.authorityTarget, "task.control", `/api/v1/app/agent-tasks/${taskId}/control`, input);
    if (request.prior) {
      // Stop recovery remains available after an AI grant is withdrawn.
      return input.action === "cancel" || input.action === "pause" ? JSON.parse(request.prior.outcome!) as AgentTaskMutationAck : this.priorAck(credential, request.prior);
    }
    return this.store.transaction(() => {
      const current = this.owned(credential, taskId); this.repository.expected(current, input.expectedRevision);
      if (terminal(current.view.status)) stale("Terminal tasks cannot be restarted.");
      if (current.view.status === "reconciling" && input.action !== "cancel") stale("An unproven original must be reconciled before any further execution.");
      let updated: AgentTaskRecord;
      if (input.action === "pause" || input.action === "cancel") {
        this.clearSecureInputs(taskId);
        const old = this.authorization.controlSnapshot(taskId), stopped = this.authorization.stopAuthorization(credential, taskId, { contractVersion: 1, requestId: input.requestId, expectedRevision: old.revision });
        if (current.lease) this.store.run("UPDATE agent_attempts SET status='abandoned' WHERE id=?", current.lease.attemptId);
        const requestedTerminalStatus = input.action === "cancel" ? "canceled" : "suspended";
        updated = this.repository.save({ ...current, lease: null, dispatchRequested: false, view: { ...this.invalidate(current), stopRequested: true, requestedTerminalStatus,
          generation: stopped.generation, mandate: this.authorization.controlSnapshot(taskId).mandate, status: requestedTerminalStatus, attentionReason: null } });
      } else {
        if (input.action === "resume" && current.view.status !== "suspended") stale();
        if (input.action === "renew" && (input.expectedMandateRevision !== current.view.mandate.revision || input.expectedRecipeInputRevision !== current.view.recipeInputRevision)) stale();
        const duration = input.action === "renew" ? input.durationSeconds : Math.floor((Date.parse(current.view.mandate.expiresAt) - this.now()) / 1000);
        if (duration < 1) stale("Renew this expired mandate explicitly before continuing.");
        updated = this.renew(credential, current, input.requestId, input.action === "renew" ? input.recipeControlInput : current.view.recipeInput,
          input.action === "renew" ? input.mode : current.view.mode, input.action === "renew" ? input.allowedEffects : current.view.mandate.allowedEffects, duration);
      }
      this.repository.activity(updated, `task.${input.action}`, "human", request.actorId); return this.remember(updated, request.actorId, "task.control", input.requestId, request.requestDigest);
    });
  }
  async requestOutcome(credential: CredentialAuthority, target: AgentAuthorityTarget, family: string, requestId: string, requestDigest: string, fence = false, taskId?: string) {
    if (!["task.create", "task.review", "task.decision", "task.input", "task.control", "task.execute"].includes(family)) throw new HttpError(400, "REQUEST_FAMILY_INVALID", "Use a registered task mutation family.");
    const actorId = this.human(credential); this.authorization.catalog(credential, target);
    if (taskId) { const record = this.owned(credential, taskId); if (canonical(record.view.authorityTarget) !== canonical(target)) denied(); this.authorization.authorization(credential, taskId); }
    return this.store.transaction(() => {
      credential.current(); const row = this.repository.request(actorId, target, family, requestId, requestDigest);
      if (!row && !fence) throw new HttpError(404, "REQUEST_OUTCOME_UNKNOWN", "No retained outcome is known. Absence does not prove no effect.", { absenceProvesNoEffect: false });
      if (row?.task_id) { this.owned(credential, row.task_id); this.authorization.authorization(credential, row.task_id); }
      return fence ? this.repository.fence(actorId, target, family, requestId, requestDigest) : this.repository.outcome(row!);
    });
  }
  async activities(credential: CredentialAuthority, taskId: string, after: number) { await this.view(credential, taskId); const activities = this.repository.activities(taskId, after); credential.current(); return { activities }; }
  private async originalView(credential: CredentialAuthority, taskId: string, actionId: string) {
    const record = this.owned(credential, taskId), { recipe } = this.registered(record.view);
    if (!recipe.revalidateOriginal || !recipe.retainOriginalRead || !invokeAgentSync(recipe.retainOriginalRead, record.view.scope))
      return this.view(credential, taskId);
    const admitted = this.authorization.admitOriginalRead(credential, taskId);
    await recipe.revalidateOriginal({ task: record.view, reference: record.reference, authorization: admitted.authorization }, actionId);
    admitted.current();
    const latest = this.repository.get(taskId);
    if (latest.view.generation !== record.view.generation || latest.view.recipeInputRevision !== record.view.recipeInputRevision)
      throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Task authority changed during this original read.");
    return latest.view;
  }
  async actionOutcome(credential: CredentialAuthority, taskId: string, actionId: string) {
    const view = await this.originalView(credential, taskId, actionId), { recipe } = this.registered(view);
    // The read revalidates current identity, native/domain read scope and rollout.
    // A retired mandate hides executable task content. A compiled domain may
    // retain only its exact admitted original, without restoring that mandate.
    const retained = recipe.retainOriginalRead && invokeAgentSync(recipe.retainOriginalRead, view.scope);
    const action = (retained ? this.owned(credential, taskId).view.actions : view.actions).find(item => item.id === actionId);
    if (!action) throw new HttpError(404, "ACTION_UNAVAILABLE", "This task original is unavailable.");
    const tool = recipe.tools.find(item => item.id === action.toolId && item.version === action.toolVersion);
    if (!tool) stale("The original tool interpretation is unavailable.");
    const recovered = invokeAgentSync(tool.recover, action, view.scope);
    if (action.state === "committed" && (!action.receipt || !recovered || canonical(recovered) !== canonical(action.receipt))) stale("The exact original receipt cannot be confirmed.");
    if (recovered) invokeAgentSync(tool.validateReceipt, recovered, { action, scope: view.scope });
    this.authorization.authorization(credential, taskId, retained && recipe.revalidateOriginal ? "original" : "read"); credential.current();
    return { taskId, actionId, operationId: action.operationId, state: action.state, receipt: recovered ?? null };
  }
  /** This signed witness is issued only after an exact compiled original read succeeds. */
  originalPublicationWitness(credential: CredentialAuthority, taskId: string, actionId: string): AgentOriginalPublicationWitness | null {
    const record = this.owned(credential, taskId), { recipe } = this.registered(record.view);
    if (!recipe.revalidateOriginal || !recipe.retainOriginalRead || !invokeAgentSync(recipe.retainOriginalRead, record.view.scope)) return null;
    const action = record.view.actions.find(value => value.id === actionId);
    if (!action) throw new HttpError(404, "ACTION_UNAVAILABLE", "This task original is unavailable.");
    if (action.state === "prepared") return null;
    const admitted = this.authorization.admitOriginalRead(credential, taskId);
    admitted.current();
    const token = createHmac("sha256", this.originalPublicationKey).update(canonical({ credential: credential.reference, taskId, action,
      generation: record.view.generation, recipeInputRevision: record.view.recipeInputRevision, authority: admitted.witness,
      domainAdmission: recipe.originalPublicationFingerprint ? invokeAgentSync(recipe.originalPublicationFingerprint, record.view) : null })).digest("hex");
    credential.current(); return { taskId, actionId, token };
  }
  /** Revalidate exact compiled originals, then fence every witness after the last await. */
  async verifyOriginalPublication(credential: CredentialAuthority, target: AgentAuthorityTarget, witnesses: AgentOriginalPublicationWitness[]) {
    this.authorization.catalog(credential, target);
    const seen = new Set<string>();
    for (const witness of witnesses) {
      const identity = witness.taskId + ":" + witness.actionId;
      if (seen.has(identity)) throw new HttpError(400, "AGENT_INPUT_INVALID", "Use each exact original publication witness once.");
      seen.add(identity);
      const record = this.owned(credential, witness.taskId);
      if (canonical(record.view.authorityTarget) !== canonical(target)) denied();
      const current = this.originalPublicationWitness(credential, witness.taskId, witness.actionId);
      if (!current || !timingSafeEqual(Buffer.from(current.token, "hex"), Buffer.from(witness.token, "hex")))
        throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Original publication authority changed. Read current originals again.");
    }
    for (const witness of witnesses) await this.actionOutcome(credential, witness.taskId, witness.actionId);
    // The reply owner invokes this synchronous guard after its caller await.
    // No Promise continuation separates the final full-set check from json.
    return () => {
      for (const witness of witnesses) {
        const current = this.originalPublicationWitness(credential, witness.taskId, witness.actionId);
        if (!current || !timingSafeEqual(Buffer.from(current.token, "hex"), Buffer.from(witness.token, "hex")))
          throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Original publication authority changed. Read current originals again.");
      }
      credential.current(); return { current: true as const };
    };
  }
  /** Candidate identities stay internal. Each reply exposes at most one exact-authorized original. */
  async actionOriginals(credential: CredentialAuthority, target: AgentAuthorityTarget, cursor?: string) {
    const actorId = this.human(credential); this.authorization.catalog(credential, target);
    if (cursor && !/^[1-9]\d{0,15}:(?:[0-9]|[12][0-9]|3[0-2])$/.test(cursor)) throw new HttpError(400, "AGENT_INPUT_INVALID", "Use the returned original history cursor.");
    const [before, offset] = cursor ? cursor.split(":").map(Number) : [Number.MAX_SAFE_INTEGER, 0];
    if (!Number.isSafeInteger(before)) throw new HttpError(400, "AGENT_INPUT_INVALID", "Use the returned original history cursor.");
    const candidates = this.repository.originalCandidates(actorId, target, before);
    for (const candidate of candidates) {
      const { recipe } = this.registered(candidate.record.view);
      if (!recipe.revalidateOriginal || !recipe.retainOriginalRead || !invokeAgentSync(recipe.retainOriginalRead, candidate.record.view.scope)) continue;
      const actions = candidate.record.view.actions;
      for (let index = candidate.sequence === before ? offset! : 0; index < actions.length; index++) {
        const action = actions[index]!;
        if (action.state === "prepared") continue;
        try {
          const original = await this.actionOutcome(credential, candidate.record.view.taskId, action.id);
          credential.current();
          // No further await follows this exact original's current read checks.
          return { entries: [{ taskId: original.taskId, actionId: original.actionId, operationId: original.operationId, state: original.state, toolId: action.toolId }], nextCursor: `${candidate.sequence}:${index + 1}`, publicationWitness: this.originalPublicationWitness(credential, original.taskId, original.actionId) };
        } catch (error) {
          if (!(error instanceof HttpError) || ![403, 404, 409, 410].includes(error.status)) throw error;
          credential.current();
        }
      }
    }
    credential.current();
    return { entries: [], nextCursor: candidates.length === 20 ? `${candidates.at(-1)!.sequence}:32` : null, publicationWitness: null };
  }
  private recoverStartup() {
    this.store.transaction(() => {
      for (const record of this.repository.all()) {
        try {
          if (record.journalMismatch || record.view.status === "reconciling") throw new Error("Unproven original journal");
          const { recipe, fingerprint } = this.registered(record.view);
          if (fingerprint !== record.runtimeFingerprint) throw new Error("Changed runtime");
          for (const action of record.view.actions) {
            const tool = recipe.tools.find(tool => tool.id === action.toolId && tool.version === action.toolVersion); if (!tool) throw new Error("Missing original tool");
            const recovered = invokeAgentSync(tool.recover, action, record.view.scope);
            if (action.state === "committed") {
              if (!action.receipt || !recovered || canonical(action.receipt) !== canonical(recovered)) throw new Error("Original receipt mismatch");
              invokeAgentSync(tool.validateReceipt, action.receipt, { action, scope: record.view.scope });
            } else if (recovered) { invokeAgentSync(tool.validateReceipt, recovered, { action, scope: record.view.scope }); action.receipt = recovered; action.state = "committed"; }
            else if (["admitted", "dispatching", "pending", "effect_unknown"].includes(action.state)) throw new Error("Unknown original effect");
          }
          if (record.lease) this.store.run("UPDATE agent_attempts SET status='abandoned' WHERE id=?", record.lease.attemptId);
          const updated = this.repository.save({ ...record, lease: null, view: { ...record.view, status: record.view.status === "running" ? "queued" : record.view.status } });
          if (updated.view.status === "queued" && !updated.view.stopRequested) this.repository.wake(updated);
        } catch {
          const updated = this.repository.save({ ...record, lease: null, view: { ...this.invalidate(record), status: "reconciling", attentionReason: "The original execution cannot be proven. Native review is required." } });
          this.repository.activity(updated, "task.reconciliation-required", "system", "agent-runtime");
        }
      }
    });
  }
  private schedule() { if (this.closed || this.scheduled) return; this.scheduled = true; queueMicrotask(() => { this.scheduled = false; if (!this.closed) this.pump(); }); }
  private cancelEndedAttempts() {
    for (const [taskId, attempt] of this.running) {
      try { const record = this.repository.get(taskId); if (record.view.generation !== attempt.generation || record.view.stopRequested) attempt.controller.abort(); else this.authorization.authorizeTask(taskId); }
      catch { attempt.controller.abort(); }
    }
    for (const [key, input] of this.secureInputs) { const taskId = key.split(":")[0]!; try { const record = this.repository.get(taskId); if (record.view.generation !== input.generation || record.view.stopRequested) this.secureInputs.delete(key); else this.authorization.authorizeTask(taskId); } catch { this.secureInputs.delete(key); } }
  }
  private pump() {
    for (const taskId of this.repository.pending()) {
      if (this.running.size >= 4) break; if (this.running.has(taskId)) continue;
      const record = this.repository.get(taskId);
      if (!["queued", "waiting_source"].includes(record.view.status) || record.view.stopRequested) { this.repository.handled(taskId, record.view.revision); continue; }
      const targets = [...this.running.keys()].map(id => this.repository.get(id));
      if (targets.filter(item => canonical(item.view.authorityTarget) === canonical(record.view.authorityTarget)).length >= 2) continue;
      this.repository.handled(taskId, record.view.revision);
      const controller = new AbortController();
      const promise = this.execute(taskId, controller.signal).finally(() => { this.running.delete(taskId); this.schedule(); });
      this.running.set(taskId, { promise, generation: record.view.generation, controller });
    }
  }
  private async execute(taskId: string, signal: AbortSignal) {
    let lease: AgentTaskLease | undefined; let heartbeat: NodeJS.Timeout | undefined;
    try {
      let record = this.store.transaction(() => this.repository.claim(this.repository.get(taskId), this.owner)); lease = record.lease!;
      heartbeat = setInterval(() => { try { this.repository.heartbeat(taskId, lease!); } catch { if (heartbeat) clearInterval(heartbeat); } }, 10_000); heartbeat.unref();
      while (!this.closed) {
        record = this.repository.get(taskId); this.repository.assertLease(record, lease);
        if (record.readCount >= 20 || record.stepCount >= 10) throw new HttpError(409, "TASK_BUDGET_EXHAUSTED", "This task reached its bounded execution budget.");
        const context = await this.context(record, undefined, signal), { recipe } = this.registered(record.view);
        this.repository.assertLease(this.repository.get(taskId), lease);
        const approved = context.task.proposals.find(item => item.state === "approved");
        if (approved) {
          if (record.view.actions.length >= 8) throw new HttpError(409, "TASK_BUDGET_EXHAUSTED", "This task reached its bounded effect budget.");
          const tool = recipe.tools.find(item => item.id === approved.toolId && item.version === approved.toolVersion);
          const secure = this.secureInputs.get(`${taskId}:${approved.id}`);
          if (recipe.dispatchMode === "explicit" && !record.dispatchRequested || tool?.secureInput && (!secure || secure.generation !== record.view.generation || secure.proposalDigest !== approved.digest)) {
            this.store.transaction(() => { const current = this.repository.get(taskId); this.repository.assertLease(current, lease!);
              this.repository.finish(this.repository.save({ ...current, dispatchRequested: false, view: { ...current.view, status: "waiting_input", attentionReason: "Explicit execution and fresh secure input are required before this approved step." } })); }); return;
          }
          await this.dispatch(context, approved, lease); this.secureInputs.delete(`${taskId}:${approved.id}`); continue;
        }
        const next = await awaitAgentWork(this.adapter.next(recipe, context), signal);
        this.repository.assertLease(this.repository.get(taskId), lease); this.authorization.authorizeTask(taskId);
        // A model can propose registered work. Completion always comes from the compiled procedure.
        let chosen = next;
        if (next.kind === "complete") {
          if (invokeAgentSync(recipe.next, context).kind !== "complete") stale("A planner cannot declare a task complete.");
          const fresh = await this.context(this.repository.get(taskId), undefined, signal);
          chosen = invokeAgentSync(recipe.next, fresh);
        }
        this.store.transaction(() => {
          const current = this.repository.get(taskId); this.repository.assertLease(current, lease!); this.authorization.authorizeTask(taskId);
          const view = this.project(current.view, chosen);
          const updated = this.repository.save({ ...current, readCount: current.readCount + 1, stepCount: current.stepCount + 1, view });
          this.repository.activity(updated, `task.${view.status}`, "agent", view.agentActorId);
          const finished = this.repository.finish(updated);
          if (chosen.kind === "wait") this.repository.wake(finished, (Number.isFinite(chosen.retryAfterSeconds) ? Math.min(300, Math.max(1, chosen.retryAfterSeconds!)) : 30) * 1000);
        }); return;
      }
    } catch (error) {
      if (!this.closed) this.store.transaction(() => {
        const record = this.repository.get(taskId); if (!lease || record.lease?.attemptId !== lease.attemptId || record.view.generation !== lease.taskGeneration) return;
        const reason = error instanceof HttpError ? error.message : "The registered task runtime failed before a confirmed effect.";
        const updated = this.repository.save({ ...record, view: { ...this.invalidate(record), status: "suspended", attentionReason: reason } });
        this.repository.activity(updated, "task.suspended", "system", "agent-runtime"); this.repository.finish(updated);
      });
    } finally { if (heartbeat) clearInterval(heartbeat); }
  }
  private project(view: AgentTaskView, next: AgentRecipeNext): AgentTaskView {
    const expiry = instant(Math.min(Date.parse(view.mandate.expiresAt), this.now() + 600_000));
    if (next.kind === "review") return { ...view, status: "waiting_input", reviewRequests: [{ id: randomUUID(), ...next, generation: view.generation, expiresAt: expiry }].map(({ kind: _kind, ...item }) => item), inputRequests: [], attentionReason: next.label };
    if (next.kind === "input") return { ...view, status: "waiting_input", inputRequests: [{ id: randomUUID(), ...next, generation: view.generation, expiresAt: expiry }].map(({ kind: _kind, ...item }) => item), reviewRequests: [], attentionReason: next.label };
    if (next.kind === "wait") return { ...view, status: "waiting_source", attentionReason: next.reason };
    if (next.kind === "complete") return { ...view, status: next.status, disposition: next.disposition, attentionReason: next.summary, completionCriteria: next.criteria,
      reviewRequests: [], inputRequests: [], artifacts: next.artifacts.map(item => ({ ...item, id: randomUUID(), taskId: view.taskId, createdAt: instant(this.now()) })) };
    if (next.kind === "plan") {
      if (!next.steps.length || next.steps.length > 8 || new Set(next.steps.map(item => item.stepId)).size !== next.steps.length) stale("Use a bounded exact ordered plan.");
      const id = randomUUID(); let projected = view; const proposalIds: string[] = [];
      for (const [index, step] of next.steps.entries()) {
        projected = this.project(projected, step); const proposal = projected.proposals.at(-1)!;
        const { digest: _digest, ...body } = { ...proposal, planId: id, stepId: step.stepId, planOrdinal: index + 1 };
        const exact = { ...body, digest: digest(canonical(body)) }; projected.proposals[projected.proposals.length - 1] = exact; proposalIds.push(exact.id);
      }
      const plan = { id, taskId: view.taskId, generation: view.generation, mandateId: view.mandate.id, mandateRevision: view.mandate.revision,
        recipeInputRevision: view.recipeInputRevision, recipeInputDigest: digest(canonical(view.recipeInput)), proposalIds,
        presentation: agentTypedValueSchema.parse(next.presentation), digest: "0".repeat(64), state: "prepared" as const, expiresAt: expiry };
      plan.digest = this.planDigest(projected, plan); return { ...projected, plans: [...view.plans, plan] };
    }
    const { recipe } = this.registered(view), tool = recipe.tools.find(tool => tool.id === next.toolId && tool.version === next.toolVersion);
    if (!tool || view.mode !== "resolve" || !view.mandate.allowedEffects.includes(tool.effect)) denied();
    const proposal = { id: randomUUID(), revision: 1, taskId: view.taskId, operationId: randomUUID(), toolId: tool.id, toolVersion: tool.version,
      input: invokeAgentSync(tool.parseInput, next.input), presentation: agentTypedValueSchema.parse(next.presentation), dependenciesDigest: next.dependenciesDigest, reviewId: next.reviewId ?? null,
      mandateId: view.mandate.id, mandateRevision: view.mandate.revision, generation: view.generation,
      recipeInputRevision: view.recipeInputRevision, recipeInputDigest: digest(canonical(view.recipeInput)), expiresAt: expiry, state: "prepared" as const };
    return { ...view, status: "waiting_approval", proposals: [...view.proposals, { ...proposal, digest: digest(canonical(proposal)) }], reviewRequests: [], inputRequests: [], attentionReason: "Review this exact proposed effect." };
  }
  private async dispatch(context: AgentRecipeContext, proposal: AgentTaskProposal, lease: AgentTaskLease) {
    this.exactProposal(context, proposal);
    const { recipe } = this.registered(context.task), tool = recipe.tools.find(tool => tool.id === proposal.toolId && tool.version === proposal.toolVersion)!;
    const decision = context.task.decisions.find(item => item.proposalId === proposal.id && item.decision === "approve" && item.state === "active"), review = context.task.reviews.find(item => item.id === proposal.reviewId);
    if (!decision || decision.approverActorId !== context.task.ownerActorId || decision.proposalDigest !== proposal.digest || Date.parse(decision.expiresAt) <= this.now()) stale();
    const actionId = randomUUID(), execution = { contractVersion: 1 as const, taskId: context.task.taskId, attemptId: lease.attemptId, actionId,
      agentActorId: context.task.agentActorId, agentInstallationId: context.task.installationId, profileId: context.task.profileId, profileVersion: context.task.profileVersion,
      delegatorActorId: context.task.ownerActorId, mandateId: context.task.mandate.id, mandateRevision: context.task.mandate.revision, taskGeneration: context.task.generation,
      proposalId: proposal.id, proposalRevision: proposal.revision, proposalDigest: proposal.digest, decisionId: decision.id, approverActorId: decision.approverActorId,
      ...(review ? { reviewId: review.id, reviewerActorId: review.reviewerActorId } : {}) };
    const intent = { typeId: tool.id, version: tool.version, payload: proposal.input }, action: AgentTaskAction = { id: actionId, taskId: context.task.taskId, attemptId: lease.attemptId,
      proposalId: proposal.id, operationId: proposal.operationId, toolId: tool.id, toolVersion: tool.version, state: "prepared", intent,
      intentDigest: digest(canonical(intent)), receipt: null, execution, createdAt: instant(this.now()), updatedAt: instant(this.now()) };
    let commitWindowOpen = false;
    const witness = () => {
      if (!commitWindowOpen) stale("This local effect is outside its synchronous commit transaction.");
      if (this.closed || context.signal?.aborted) stale("This task attempt ended before its effect.");
      const current = this.repository.get(context.task.taskId); this.repository.assertLease(current, lease);
      this.authorization.authorizeTask(current.view.taskId);
      if (this.registered(current.view).fingerprint !== current.runtimeFingerprint || current.view.recipeInputRevision !== proposal.recipeInputRevision
        || current.view.generation !== proposal.generation || current.view.mandate.id !== proposal.mandateId || Date.parse(proposal.expiresAt) <= this.now()) stale();
      const savedProposal = current.view.proposals.find(item => item.id === proposal.id), savedDecision = current.view.decisions.find(item => item.id === decision.id);
      if (!savedProposal || savedProposal.state !== "approved" && !(savedProposal.state === "consumed" && savedDecision?.actionId === actionId)
        || savedProposal.digest !== proposal.digest || !savedDecision || savedDecision.state !== "active" && !(savedDecision.state === "consumed" && savedDecision.actionId === actionId)
        || savedDecision.proposalDigest !== proposal.digest) stale();
      if (review) { const savedReview = current.view.reviews.find(item => item.id === review.id); if (!savedReview || savedReview.state !== "active" && !(savedReview.state === "consumed" && savedReview.consumedActionId === actionId)
        || savedReview.generation !== current.view.generation || Date.parse(savedReview.expiresAt) <= this.now() || savedReview.dependenciesDigest !== proposal.dependenciesDigest) stale(); }
    };
    await this.authorization.readDelegated(context.reference, tool.permission, async () => undefined);
    await this.authorization.executeDelegated(context.reference, tool.effect, async () => {
      const secureInput = this.secureInputs.get(`${context.task.taskId}:${proposal.id}`);
      const prepared = await awaitAgentWork(tool.prepare({ ...context, proposal, decision, review, execution, finalWitness: witness,
        ...(secureInput ? { secureInput: secureInput.payload } : {}) }), context.signal);
      const commit = prepared?.commit;
      if (typeof commit !== "function" || Object.prototype.toString.call(commit) !== "[object Function]" || "then" in commit)
        throw new HttpError(400, "AGENT_INPUT_INVALID", "A registered local effect must provide a synchronous callback.");
      const fresh = await this.context(this.repository.get(context.task.taskId), undefined, context.signal); this.exactProposal(fresh, proposal);
      return () => {
        commitWindowOpen = true;
        try {
          witness(); let current = this.repository.get(context.task.taskId);
          current = this.repository.save({ ...current, view: { ...current.view,
            actions: [...current.view.actions, { ...action, state: "admitted" }],
            proposals: current.view.proposals.map(item => item.id === proposal.id ? { ...item, state: "consumed" } : item),
            decisions: current.view.decisions.map(item => item.id === decision.id ? { ...item, state: "consumed", actionId } : item),
            reviews: current.view.reviews.map(item => item.id === review?.id ? { ...item, state: "consumed", consumedActionId: actionId } : item) } });
          const result = invokeAgentSync(commit);
          const receipt = agentTypedValueSchema.parse(result); invokeAgentSync(tool.validateReceipt, receipt, { action, scope: context.task.scope });
          const latest = this.repository.get(context.task.taskId);
          const updated = this.repository.save({ ...latest, readCount: latest.readCount + 1, stepCount: latest.stepCount + 1, view: { ...latest.view,
            actions: latest.view.actions.map(item => item.id === actionId ? { ...item, state: "committed", receipt, updatedAt: instant(this.now()) } : item),
            plans: latest.view.plans.map(plan => plan.proposalIds.every(id => latest.view.proposals.some(item => item.id === id && item.state === "consumed")) ? { ...plan, state: "consumed" } : plan) } });
          this.repository.activity(updated, "action.committed", "agent", context.task.agentActorId, [actionId, proposal.id]);
          return receipt;
        } finally { commitWindowOpen = false; }
      };
    });
  }
  private clearSecureInputs(taskId: string) { for (const key of this.secureInputs.keys()) if (key.startsWith(`${taskId}:`)) this.secureInputs.delete(key); }
  async executeApproved(credential: CredentialAuthority, taskId: string, value: unknown) {
    const input = agentTaskExecuteSchema.parse(value), record = this.owned(credential, taskId), { recipe } = this.registered(record.view);
    if (recipe.dispatchMode !== "explicit") stale("This recipe does not accept an explicit execution request.");
    const safeInput = { ...input, inputs: input.inputs.map(({ payload: _payload, ...binding }) => binding) };
    const request = this.request(credential, record.view.authorityTarget, "task.execute", `/api/v1/app/agent-tasks/${taskId}/execute`, safeInput);
    if (request.prior) return this.priorAck(credential, request.prior);
    this.repository.expected(record, input.expectedRevision); const context = await this.context(record, "ai.tasks.delegate");
    const proposals = record.view.proposals.filter(item => item.state === "approved"), plan = proposals[0]?.planId ? record.view.plans.find(item => item.id === proposals[0]!.planId) : undefined;
    if (terminal(record.view.status) || !proposals.length || record.view.generation !== input.generation || record.view.mandate.id !== input.mandateId
      || record.view.mandate.revision !== input.mandateRevision || (plan?.digest ?? null) !== input.planDigest) stale();
    const temporary = input.inputs.map(item => {
      const proposal = proposals.find(proposal => proposal.id === item.proposalId && proposal.digest === item.proposalDigest);
      const secure = proposal && recipe.tools.find(tool => tool.id === proposal.toolId && tool.version === proposal.toolVersion)?.secureInput;
      if (!proposal || !secure || secure.typeId !== item.inputTypeId || secure.version !== item.inputVersion) stale("The secure input belongs to another approved step.");
      return { proposal, payload: invokeAgentSync(secure.parse, item.payload) };
    });
    if (new Set(temporary.map(item => item.proposal.id)).size !== temporary.length) stale();
    for (const proposal of proposals) { this.exactProposal(context, proposal); const secure = recipe.tools.find(tool => tool.id === proposal.toolId)?.secureInput;
      if (secure && !temporary.some(item => item.proposal.id === proposal.id)) stale("Supply a fresh secure input for every pending credential step."); }
    return this.store.transaction(() => {
      credential.current(); const current = this.owned(credential, taskId);
      const recheck = this.request(credential, current.view.authorityTarget, "task.execute", `/api/v1/app/agent-tasks/${taskId}/execute`, safeInput); if (recheck.prior) return this.priorAck(credential, recheck.prior);
      this.repository.expected(current, input.expectedRevision); this.authorization.authorizeTask(taskId);
      const updated = this.repository.save({ ...current, dispatchRequested: true, view: { ...current.view, status: "queued", attentionReason: null } });
      this.repository.activity(updated, "task.execution-requested", "human", request.actorId);
      const ack = this.remember(updated, request.actorId, "task.execute", input.requestId, request.requestDigest);
      this.store.afterCommit(() => { for (const item of temporary) this.secureInputs.set(`${taskId}:${item.proposal.id}`, { generation: updated.view.generation, proposalDigest: item.proposal.digest, payload: item.payload }); });
      return ack;
    });
  }
  async close() { this.closed = true; this.secureInputs.clear(); clearInterval(this.timer); this.removeListener(); for (const attempt of this.running.values()) attempt.controller.abort(); await Promise.allSettled([...this.running.values()].map(attempt => attempt.promise)); }
}
