import { agentAuthorityTargetSchema, agentTaskCreateSchema, agentTaskReviewSubmitSchema, agentTaskDecisionSubmitSchema, agentTaskInputSubmitSchema, agentTaskControlSchema, canonicalAgentTaskRequest, type AgentAuthorityTarget, type AgentCatalog, type AgentTaskCreate, type AgentTaskView } from "@airline/contracts";
import { RequestError, StaleContextError, type ContextLease } from "@airline/operational-client";
import type { AgentRequestIndex, AgentTaskApi } from "./api";

type AgentStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export interface AgentTaskFrame {
  catalog?: AgentCatalog; tasks: AgentTaskView[]; task?: AgentTaskView;
  loading: boolean; pending: boolean; stale: boolean; problem: string;
  original?: AgentRequestIndex; goal: string; reviewNote: string; inputText: string;
}
const empty = (): AgentTaskFrame => ({ tasks: [], loading: false, pending: false, stale: true, problem: "", goal: "", reviewNote: "", inputText: "" });
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().filter(key => record[key] !== undefined).map(key => `${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`;
}
export async function agentRequestDigest(method: "POST", path: string, body: unknown) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalAgentTaskRequest(method, path, body)));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
export function agentRequestStorageKey(actorId: string, target: AgentAuthorityTarget) { return `airline-agent-request-v1:named:${encodeURIComponent(actorId)}:${encodeURIComponent(canonical(target))}`; }
function readIndex(raw: string, actorId: string, target: AgentAuthorityTarget): AgentRequestIndex {
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Invalid original request index.");
  const row = value as Record<string, unknown>;
  const keys = ["version", "realm", "actorId", "authorityTarget", "requestId", "requestDigest", "routeFamily", "taskId", "submittedRevision"];
  const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
  if (Object.keys(row).some(key => !keys.includes(key)) || row.version !== 1 || row.realm !== "named" || row.actorId !== actorId
    || canonical(agentAuthorityTargetSchema.parse(row.authorityTarget)) !== canonical(target)
    || typeof row.requestId !== "string" || !uuid.test(row.requestId) || typeof row.requestDigest !== "string" || !/^[a-f\d]{64}$/.test(row.requestDigest)
    || typeof row.routeFamily !== "string" || !["task.create", "task.review", "task.decision", "task.input", "task.control"].includes(row.routeFamily)
    || row.taskId !== undefined && (typeof row.taskId !== "string" || !uuid.test(row.taskId))
    || row.submittedRevision !== undefined && (!Number.isSafeInteger(row.submittedRevision) || Number(row.submittedRevision) < 1)
    || row.routeFamily !== "task.create" && row.taskId === undefined) throw Error("Invalid original request index.");
  return row as unknown as AgentRequestIndex;
}

/** Target-aware projection owner. Storage retains pointers, never protected task data. */
export class AgentTaskController {
  private state = empty();
  private listeners = new Set<() => void>();
  private requests = new Set<AbortController>();
  private retired = false;
  private readSequence = 0;
  private goalRevision = 0;
  private noteRevision = 0;
  private inputRevision = 0;
  private rawIndex: string | null = null;
  private storageBlocked = false;
  readonly storageKey: string;
  constructor(private readonly options: { actorId: string; authorityTarget: AgentAuthorityTarget; api: AgentTaskApi; capture(): ContextLease; storage: AgentStorage; refreshAccess?(): Promise<void> }) {
    this.storageKey = agentRequestStorageKey(options.actorId, options.authorityTarget);
    try {
      this.rawIndex = options.storage.getItem(this.storageKey);
      if (this.rawIndex) this.state.original = readIndex(this.rawIndex, options.actorId, options.authorityTarget);
    } catch { this.storageBlocked = true; this.state.problem = "Saved AI request cannot be confirmed. Preserve its bytes before starting another task."; }
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<AgentTaskFrame>) {
    if (this.retired) return;
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
  editGoal(value: string) { this.goalRevision++; this.publish({ goal: value }); }
  captureGoal() { return { text: this.state.goal, revision: this.goalRevision }; }
  editReviewNote(value: string) { this.noteRevision++; this.publish({ reviewNote: value }); }
  editInput(value: string) { this.inputRevision++; this.publish({ inputText: value }); }
  private request() {
    const lease = this.options.capture(), controller = new AbortController();
    if (this.retired || !lease.isCurrent() || lease.context.realm !== "named" || lease.context.actorId !== this.options.actorId) throw new StaleContextError();
    this.requests.add(controller);
    const context: ContextLease = { context: lease.context, signal: AbortSignal.any([lease.signal, controller.signal]), isCurrent: () => !this.retired && !controller.signal.aborted && lease.isCurrent() };
    return { context, finish: () => this.requests.delete(controller) };
  }
  private failed(error: unknown, context: ContextLease, uncertainty = false) {
    if (!context.isCurrent() || error instanceof StaleContextError) return;
    const denied = error instanceof RequestError && [401, 403, 404].includes(error.status);
    this.publish({ stale: true, ...(denied ? { task: undefined, tasks: [], catalog: undefined, goal: "", reviewNote: "", inputText: "", pending: false, loading: false } : {}), problem: uncertainty ? "The original request needs confirmation. Check its saved outcome before another action." : error instanceof Error ? error.message : "Agent work could not be confirmed." });
    if (denied) {
      ++this.readSequence;
      for (const request of this.requests) request.abort(); this.requests.clear();
      void this.options.refreshAccess?.();
    }
  }
  private install(task: AgentTaskView) {
    if (canonical(task.authorityTarget) !== canonical(this.options.authorityTarget)) throw Error("The task belongs to another authority target.");
    this.publish({ task, tasks: [task, ...this.state.tasks.filter(row => row.taskId !== task.taskId)].slice(0, 50), stale: false, problem: "" });
  }
  async refresh(taskId = this.state.task?.taskId, notice?: "scope_revoked") {
    if (notice === "scope_revoked") {
      if (taskId !== this.state.task?.taskId && taskId !== this.state.original?.taskId) return;
      ++this.readSequence;
      for (const request of this.requests) request.abort(); this.requests.clear();
      this.goalRevision++; this.noteRevision++; this.inputRevision++;
      this.publish({ task: undefined, tasks: [], catalog: undefined, goal: "", reviewNote: "", inputText: "", pending: false, loading: false, stale: true, problem: "Task authority changed. Confirm the current view before continuing." });
    }
    if (this.state.pending) return;
    const request = this.request(), sequence = ++this.readSequence;
    this.publish({ loading: true });
    try {
      const [catalog, tasks, task] = await Promise.all([this.options.api.catalog(request.context, this.options.authorityTarget), this.options.api.list(request.context, this.options.authorityTarget), taskId ? this.options.api.task(request.context, taskId) : undefined]);
      if (!request.context.isCurrent() || sequence !== this.readSequence) return;
      if (tasks.some(row => canonical(row.authorityTarget) !== canonical(this.options.authorityTarget)) || task && canonical(task.authorityTarget) !== canonical(this.options.authorityTarget)) throw Error("AI work belongs to another authority target.");
      this.publish({ catalog, tasks, task, stale: false, problem: this.storageBlocked ? this.state.problem : "" });
    } catch (error) { if (sequence === this.readSequence || error instanceof RequestError && [401, 403, 404].includes(error.status)) this.failed(error, request.context); }
    finally { request.finish(); if (request.context.isCurrent() && sequence === this.readSequence) this.publish({ loading: false }); }
  }
  inspect(taskId: string) { return this.refresh(taskId); }
  private persist(index?: AgentRequestIndex) {
    try {
      if (this.options.storage.getItem(this.storageKey) !== this.rawIndex) throw Error("Original AI request changed in another view.");
      if (index) {
        const raw = JSON.stringify(index);
        readIndex(raw, this.options.actorId, this.options.authorityTarget);
        this.options.storage.setItem(this.storageKey, raw); this.rawIndex = raw;
      } else { this.options.storage.removeItem(this.storageKey); this.rawIndex = null; }
      this.publish({ original: index });
    } catch {
      this.storageBlocked = true;
      this.publish({ stale: true, problem: "AI request could not be safely retained. Recover its original before continuing." });
      throw Error("AI request storage is unavailable.");
    }
  }
  private async submit(routeFamily: AgentRequestIndex["routeFamily"], path: string, body: { requestId: string; expectedRevision?: number }, send: (context: ContextLease) => Promise<AgentTaskView>, taskId?: string) {
    if (this.retired || this.state.pending || this.state.original || this.storageBlocked || this.state.stale) return false;
    const request = this.request();
    ++this.readSequence;
    this.publish({ pending: true, loading: false, problem: "" });
    try {
      const requestDigest = await agentRequestDigest("POST", path, body);
      if (!request.context.isCurrent()) return false;
      this.persist({ version: 1, realm: "named", actorId: this.options.actorId, authorityTarget: this.options.authorityTarget, requestId: body.requestId, requestDigest, routeFamily, ...(taskId ? { taskId } : {}), ...(body.expectedRevision ? { submittedRevision: body.expectedRevision } : {}) });
      const task = await send(request.context);
      if (!request.context.isCurrent()) return false;
      this.install(task); this.persist();
      return true;
    } catch (error) { this.failed(error, request.context, !!this.state.original); }
    finally { request.finish(); if (request.context.isCurrent()) this.publish({ pending: false }); }
    return false;
  }
  async create(input: AgentTaskCreate, submittedGoal = this.captureGoal()) {
    const parsed = structuredClone(agentTaskCreateSchema.parse(input)), version = submittedGoal.revision;
    if (canonical(parsed.authorityTarget) !== canonical(this.options.authorityTarget)) throw Error("Choose the exact admitted target.");
    const accepted = await this.submit("task.create", "/api/v1/app/agent-tasks", parsed, context => this.options.api.create(context, parsed));
    if (accepted && !this.retired && version === this.goalRevision) this.editGoal("");
  }
  async mutate(action: "reviews" | "decisions" | "inputs" | "control", body: { requestId: string; expectedRevision: number; [key: string]: unknown }) {
    const task = this.state.task;
    if (!task) return;
    const family = { reviews: "task.review", decisions: "task.decision", inputs: "task.input", control: "task.control" }[action];
    const parsed = structuredClone({ reviews: agentTaskReviewSubmitSchema, decisions: agentTaskDecisionSubmitSchema, inputs: agentTaskInputSubmitSchema, control: agentTaskControlSchema }[action].parse(body));
    const noteRevision = this.noteRevision, inputRevision = this.inputRevision;
    const accepted = await this.submit(family, `/api/v1/app/agent-tasks/${encodeURIComponent(task.taskId)}/${action}`, parsed, context => this.options.api.mutate(context, task.taskId, action, parsed), task.taskId);
    if (accepted && !this.retired) {
      if (action === "reviews" && noteRevision === this.noteRevision) this.editReviewNote("");
      if (action === "inputs" && inputRevision === this.inputRevision) this.editInput("");
    }
  }
  private async resolveOriginal(fence: boolean) {
    const index = this.state.original;
    if (!index || this.retired || this.state.pending) return;
    const request = this.request(); this.publish({ pending: true, problem: "" });
    try {
      const outcome = await (fence ? this.options.api.fence(request.context, index) : this.options.api.lookup(request.context, index));
      if (!request.context.isCurrent()) return;
      if (outcome.requestId !== index.requestId || outcome.requestDigest !== index.requestDigest) throw Error("The original outcome does not match the saved request.");
      if (outcome.state === "admitted" && outcome.taskId) {
        const task = await this.options.api.task(request.context, outcome.taskId);
        if (!request.context.isCurrent()) return;
        this.install(task); this.persist();
      } else if (outcome.state === "fenced" && outcome.absenceProvesNoEffect) { this.persist(); this.publish({ stale: false, problem: "The original request was abandoned before admission. You can submit again explicitly." }); }
      else this.publish({ problem: "The original outcome is unavailable. Keep its request fence until the server confirms absence." });
    } catch (error) { this.failed(error, request.context, true); }
    finally { request.finish(); if (request.context.isCurrent()) this.publish({ pending: false }); }
  }
  recover() { return this.resolveOriginal(false); }
  abandonOriginal() { return this.resolveOriginal(true); }
  retire() {
    if (this.retired) return;
    this.retired = true; ++this.readSequence;
    for (const request of this.requests) request.abort(); this.requests.clear();
    this.state = empty();
    for (const listener of this.listeners) listener(); this.listeners.clear();
  }
}
