import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { agentTaskNoticeSchema, type AgentAuthorityTarget } from "@airline/contracts";
import type { ContextLease } from "@airline/operational-client";
import { AgentTaskController } from "./controller";
import { agentTaskApi, agentTaskDecisionInput, type AgentTaskApi } from "./api";
import { createAgentTransport } from "./transport";
import type { TaskWorkbenchModel } from "./TaskWorkbench";

export interface AgentClientContext {
  actorId: string; contextKey: string; capture(): ContextLease;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  refreshAccess(): Promise<void>;
  api?: AgentTaskApi;
}
const api = agentTaskApi(createAgentTransport());
/** Presentation mounts do not own authority. Every request uses its original lease. */
export function useAgentTasks(context: AgentClientContext, target: AgentAuthorityTarget, taskId?: string) {
  const latest = useRef(context); latest.current = context;
  const [visible, setVisible] = useState(document.visibilityState === "visible");
  const targetKey = JSON.stringify(target);
  const controller = useMemo(() => new AgentTaskController({ actorId: context.actorId, authorityTarget: target, api: context.api ?? api, capture: () => latest.current.capture(), storage: context.storage, refreshAccess: () => latest.current.refreshAccess() }), [context.actorId, context.contextKey, targetKey, taskId, context.api]);
  const frame = useSyncExternalStore(controller.subscribe, controller.snapshot);
  useEffect(() => {
    const refresh = () => { setVisible(document.visibilityState === "visible"); if (document.visibilityState === "visible") void controller.refresh(taskId).catch(() => {}); };
    refresh();
    const interval = window.setInterval(refresh, 15_000);
    window.addEventListener("focus", refresh); document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(interval); window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", refresh); controller.retire(); };
  }, [controller, taskId]);
  useEffect(() => {
    const id = frame.task?.taskId;
    if (!id || frame.stale || !visible || context.api) return;
    const lease = latest.current.capture();
    const stream = new EventSource(`/api/v1/app/agent-tasks/${encodeURIComponent(id)}/events`, { withCredentials: true });
    const update = (event: MessageEvent<string>) => {
      if (!lease.isCurrent()) { stream.close(); return; }
      try {
        const notice = agentTaskNoticeSchema.parse(JSON.parse(event.data));
        if (notice.taskId !== id) return;
        if (notice.kind === "scope_revoked") stream.close();
        void controller.refresh(id, notice.kind === "scope_revoked" ? "scope_revoked" : undefined).catch(() => {});
      } catch { stream.close(); }
    };
    stream.addEventListener("message", update);
    stream.addEventListener("task", update);
    stream.addEventListener("changed", update);
    stream.addEventListener("scope_revoked", update);
    stream.addEventListener("resync_required", update);
    const closeWhenHidden = () => { if (document.visibilityState !== "visible") stream.close(); };
    document.addEventListener("visibilitychange", closeWhenHidden);
    void controller.refresh(id).catch(() => {});
    return () => { stream.close(); document.removeEventListener("visibilitychange", closeWhenHidden); };
  }, [controller, frame.task?.taskId, frame.stale, visible, context.api]);
  const model: TaskWorkbenchModel = {
    frame,
    refresh: () => { void controller.refresh().catch(() => {}); }, recover: () => { void controller.recover().catch(() => {}); }, abandonOriginal: () => { void controller.abandonOriginal().catch(() => {}); },
    editReviewNote: value => controller.editReviewNote(value), editInput: value => controller.editInput(value),
    control: action => { const task = controller.snapshot().task; if (task) void controller.mutate("control", { contractVersion: 1, requestId: crypto.randomUUID(), expectedRevision: task.revision, action }).catch(() => {}); },
    renew: input => { const task = controller.snapshot().task; if (task) void controller.mutate("control", { ...input, action: "renew", contractVersion: 1, requestId: crypto.randomUUID(), expectedRevision: task.revision, expectedMandateRevision: task.mandate.revision, expectedRecipeInputRevision: task.recipeInputRevision }).catch(() => {}); },
    review: (request, payload) => { const task = controller.snapshot().task; if (task) void controller.mutate("reviews", { contractVersion: 1, requestId: crypto.randomUUID(), expectedRevision: task.revision, reviewRequestId: request.id, reviewTypeId: request.reviewTypeId, reviewVersion: request.reviewVersion, payload }).catch(() => {}); },
    decision: (proposal, decision) => { const task = controller.snapshot().task; if (task) { try { void controller.mutate("decisions", agentTaskDecisionInput(task, proposal, decision, crypto.randomUUID())).catch(() => {}); } catch { void controller.refresh().catch(() => {}); } } },
    input: (request, payload) => { const task = controller.snapshot().task; if (task) void controller.mutate("inputs", { contractVersion: 1, requestId: crypto.randomUUID(), expectedRevision: task.revision, inputRequestId: request.id, inputTypeId: request.inputTypeId, inputVersion: request.inputVersion, payload }).catch(() => {}); },
  };
  return { controller, model };
}
