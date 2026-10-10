import {
  agentCatalogSchema, agentTaskCreateSchema, agentTaskViewSchema, agentTaskRequestOutcomeSchema,
  agentTaskRequestFenceSchema, agentTaskListSchema, agentTaskMutationAckSchema, agentTaskScopeResolveSchema, agentTaskScopeSchema, agentTaskDecisionSubmitSchema,
  type AgentAuthorityTarget, type AgentTaskCreate, type AgentTaskView, type AgentTaskProposal, type AgentTaskRequestOutcome, type AgentCatalog,
} from "@airline/contracts";
import type { ContextLease } from "@airline/operational-client";
import type { AgentTransport } from "./transport";

export interface AgentRequestIndex {
  version: 1; realm: "named"; actorId: string; authorityTarget: AgentAuthorityTarget;
  requestId: string; requestDigest: string; routeFamily: string; taskId?: string; submittedRevision?: number;
}
export interface AgentTaskApi {
  catalog(context: ContextLease, target: AgentAuthorityTarget): Promise<AgentCatalog>;
  list(context: ContextLease, target: AgentAuthorityTarget): Promise<AgentTaskView[]>;
  task(context: ContextLease, taskId: string): Promise<AgentTaskView>;
  create(context: ContextLease, input: AgentTaskCreate): Promise<AgentTaskView>;
  mutate(context: ContextLease, taskId: string, action: string, input: unknown): Promise<AgentTaskView>;
  lookup(context: ContextLease, index: AgentRequestIndex): Promise<AgentTaskRequestOutcome>;
  fence(context: ContextLease, index: AgentRequestIndex): Promise<AgentTaskRequestOutcome>;
}
export function agentTargetQuery(target: AgentAuthorityTarget) {
  return btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(target)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function agentTaskDecisionInput(task: AgentTaskView, proposal: AgentTaskProposal, decision: "approve" | "reject", requestId: string) {
  const current = task.proposals.find(item => item.id === proposal.id);
  if (!current || current.revision !== proposal.revision || current.digest !== proposal.digest) throw Error("Refresh the exact current proposal before deciding.");
  const plan = proposal.planId ? task.plans.find(item => item.id === proposal.planId) : undefined;
  if (proposal.planId && (!plan || plan.proposalIds[0] !== proposal.id || plan.state !== "prepared")) throw Error("Approve the exact entire ordered plan.");
  return agentTaskDecisionSubmitSchema.parse({ contractVersion: 1, requestId, expectedRevision: task.revision, proposalId: proposal.id, proposalRevision: proposal.revision, proposalDigest: proposal.digest, mandateId: proposal.mandateId, mandateRevision: proposal.mandateRevision, decision, ...(plan ? { planDigest: plan.digest } : {}) });
}
export function agentTaskApi(transport: AgentTransport): AgentTaskApi {
  const taskPath = (taskId: string) => `/agent-tasks/${encodeURIComponent(taskId)}` as const;
  const lookupPath = (index: AgentRequestIndex) => {
    const query = new URLSearchParams({ target: agentTargetQuery(index.authorityTarget), digest: index.requestDigest });
    if (index.routeFamily !== "task.create") query.set("routeFamily", index.routeFamily);
    if (index.taskId) query.set("taskId", index.taskId);
    return `${index.routeFamily === "task.create" ? "/agent-tasks/creations" : "/agent-requests"}/${encodeURIComponent(index.requestId)}?${query}` as const;
  };
  return {
    catalog: (context, target) => transport.request({ method: "GET", path: `/agents?target=${agentTargetQuery(target)}`, context, decode: agentCatalogSchema.parse }),
    list: async (context, target) => (await transport.request({ method: "GET", path: `/agent-tasks?target=${agentTargetQuery(target)}`, context, decode: agentTaskListSchema.parse })).tasks,
    task: (context, taskId) => transport.request({ method: "GET", path: taskPath(taskId), context, decode: agentTaskViewSchema.parse }),
    create: (context, input) => transport.request({ method: "POST", path: "/agent-tasks", body: agentTaskCreateSchema.parse(input), context, decode: agentTaskViewSchema.parse }),
    mutate: async (context, taskId, action, input) => {
      const outcome = await transport.request({ method: "POST", path: `${taskPath(taskId)}/${action}`, body: input, context, decode: agentTaskMutationAckSchema.parse });
      if (outcome.taskId !== taskId) throw Error("The admitted mutation belongs to another task.");
      return transport.request({ method: "GET", path: taskPath(taskId), context, decode: agentTaskViewSchema.parse });
    },
    lookup: (context, index) => transport.request({ method: "GET", path: lookupPath(index), context, decode: agentTaskRequestOutcomeSchema.parse }),
    fence: (context, index) => transport.request({ method: "POST", path: `${index.routeFamily === "task.create" ? "/agent-tasks/creations" : "/agent-requests"}/${encodeURIComponent(index.requestId)}/fence`, body: agentTaskRequestFenceSchema.parse({ contractVersion: 1, authorityTarget: index.authorityTarget, requestDigest: index.requestDigest, ...(index.routeFamily === "task.create" ? {} : { routeFamily: index.routeFamily, taskId: index.taskId }) }), requestId: index.requestId, context, decode: agentTaskRequestOutcomeSchema.parse }),
  };
}
export async function resolveAgentTaskScope(transport: AgentTransport, context: ContextLease, input: unknown) {
  return transport.request({ method: "POST", path: "/agent-tasks/scopes", body: agentTaskScopeResolveSchema.parse(input), context, decode: value => {
    if (!value || typeof value !== "object" || Object.keys(value).length !== 1 || !("scope" in value)) throw Error("The selected AI scope could not be confirmed.");
    return agentTaskScopeSchema.parse(value.scope);
  } });
}
