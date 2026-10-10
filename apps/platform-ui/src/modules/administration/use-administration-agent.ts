import { useEffect, useRef, useState } from "react";
import { agentTaskNoticeSchema, type AgentAuthorityTarget, type AdministrationTask, type ProductAdministrationContext } from "@airline/contracts";
import { RequestError, StaleContextError, type ContextLease } from "@airline/operational-client";
import type { GlobalModuleContext } from "../../platform/module-context";
import type { AgentWorkbenchModel } from "./AgentWorkbench";
import { administrationApi } from "./api";
import { administrationAgentApi } from "./agent-api";

const originalRequests = new Map<string, string>();
const targetKey = (target: AgentAuthorityTarget) => JSON.stringify(target);
export function useAdministrationAgent(context: GlobalModuleContext): AgentWorkbenchModel & { inspection?: ProductAdministrationContext } {
  const [inspection, setInspection] = useState<ProductAdministrationContext>(), [targets, setTargets] = useState<{ value: string; label: string }[]>([]), [selectedTarget, setSelectedTarget] = useState("");
  const [installationId, setInstallationId] = useState<string>(), [modelConfigured, setModelConfigured] = useState(false);
  const [goal, setGoal] = useState(""), [answer, setAnswer] = useState(""), [task, setTask] = useState<AdministrationTask>(), [tasks, setTasks] = useState<AdministrationTask[]>([]);
  const [loading, setLoading] = useState(true), [pending, setPending] = useState(false), [stopping, setStopping] = useState(false), [problem, setProblem] = useState(""), [uncertain, setUncertain] = useState(false);
  const current = useRef(context), goalVersion = useRef(0), answerVersion = useRef(0), readVersion = useRef(0), mutationVersion = useRef(0), requests = useRef(new Set<AbortController>()), selected = useRef(selectedTarget), taskId = useRef<string | undefined>(undefined);
  const pendingRequest = useRef(false), installed = useRef<string | undefined>(undefined), refreshCurrent = useRef<() => Promise<void>>(async () => {});
  current.current = context; selected.current = selectedTarget; taskId.current = task?.id;
  const bound = `${context.transport.realm}:${context.identity.actorId}:${selectedTarget}`;
  const activeBound = useRef(bound); activeBound.current = bound;
  const api = administrationAgentApi(context.transport), readonlyApi = administrationApi(context.transport);
  const editGoal = (value: string) => { goalVersion.current++; setGoal(value); }, editAnswer = (value: string) => { answerVersion.current++; setAnswer(value); };
  const retireAuthority = () => {
    ++readVersion.current; ++mutationVersion.current;
    for (const request of requests.current) request.abort(); requests.current.clear();
    pendingRequest.current = false; installed.current = undefined; taskId.current = undefined;
    editGoal(""); editAnswer(""); setTask(undefined); setTasks([]); setInspection(undefined); setInstallationId(undefined);
    setPending(false); setStopping(false); setLoading(false);
  };
  const failure = (error: unknown, originalId?: string) => {
    if (error instanceof StaleContextError) return;
    if (error instanceof RequestError && [401, 403, 404].includes(error.status)) {
      retireAuthority();
      void current.current.refreshAccess();
    }
    if (!(error instanceof RequestError)) { if (originalId) originalRequests.set(bound, originalId); setUncertain(true); }
    setProblem(error instanceof RequestError ? error.message : "The response could not be confirmed. Recover the original saved task before continuing.");
  };
  const read = async (lease: ContextLease, signal: AbortSignal, chosen = selected.current) => {
    const version = ++readVersion.current;
    const data = await readonlyApi.context(lease, signal);
    const nextTargets = [
      ...(data.operator ? [{ value: targetKey({ kind: "platform" }), label: "Platform account and configuration authority" }] : []),
      ...data.tenants.filter(tenant => tenant.role === "tenant-admin").map(tenant => ({ value: targetKey({ kind: "tenant", tenantId: tenant.id }), label: `${tenant.name} · tenant administration` })),
      ...data.workspaces.filter(workspace => workspace.role === "administrator" || data.tenants.some(tenant => tenant.id === workspace.tenantId && tenant.role === "tenant-admin")).map(workspace => ({ value: targetKey({ kind: "workspace", tenantId: workspace.tenantId, workspaceId: workspace.id }), label: `${workspace.name} · workspace administration` })),
    ];
    const actual = nextTargets.some(target => target.value === chosen) ? chosen : nextTargets[0]?.value ?? "";
    const [catalog, saved] = await Promise.all([actual ? api.catalog(lease, JSON.parse(actual), signal) : undefined, api.list(lease, signal)]);
    if (signal.aborted || !lease.isCurrent() || version !== readVersion.current) return;
    setInspection(data); setTargets(nextTargets); setSelectedTarget(actual);
    const installation = catalog?.catalog.installations.find(item => item.profileId === "administration.v1" && item.enabled);
    const permitted = !!catalog?.catalog.permissions.includes("ai.tasks.create") && catalog.catalog.permissions.includes("ai.admin.read");
    const nextInstallation = permitted ? installation?.id : undefined;
    if (installed.current && installed.current !== nextInstallation) {
      retireAuthority(); setProblem("Agent authority changed. Refresh the current view before continuing."); return;
    }
    installed.current = nextInstallation; setInstallationId(nextInstallation); setModelConfigured(catalog?.modelConfigured ?? false);
    const visible = saved.tasks.filter(item => targetKey(item.authorityTarget) === actual);
    setTasks(visible);
    if (taskId.current && !pendingRequest.current) setTask(visible.find(item => item.id === taskId.current));
    setUncertain(originalRequests.has(`${current.current.transport.realm}:${current.current.identity.actorId}:${actual}`));
  };
  const refresh = async () => {
    const lease = current.current.operations.capture(), controller = new AbortController(), originalBound = activeBound.current;
    requests.current.add(controller); setLoading(true);
    try { await read(lease, controller.signal); }
    catch (error) { if (!controller.signal.aborted && lease.isCurrent() && originalBound === activeBound.current) failure(error); }
    finally { requests.current.delete(controller); if (!controller.signal.aborted && lease.isCurrent()) setLoading(false); }
  };
  refreshCurrent.current = refresh;
  useEffect(() => {
    ++mutationVersion.current; pendingRequest.current = false; installed.current = undefined; setPending(false); setStopping(false); setTask(undefined); setTasks([]); setInspection(undefined); setInstallationId(undefined); setProblem("");
    void refresh();
    return () => { ++readVersion.current; for (const request of requests.current) request.abort(); requests.current.clear(); };
  }, [context.scopeRevision, context.identity.actorId, context.transport.realm]);
  useEffect(() => {
    const update = () => { if (document.visibilityState === "visible") void refreshCurrent.current(); };
    const interval = window.setInterval(update, 15_000);
    window.addEventListener("focus", update); document.addEventListener("visibilitychange", update);
    return () => { clearInterval(interval); window.removeEventListener("focus", update); document.removeEventListener("visibilitychange", update); };
  }, [context.scopeRevision, context.identity.actorId, context.transport.realm]);
  useEffect(() => {
    const id = task?.executionTaskId;
    if (!id) return;
    const lease = current.current.operations.capture(), originalBound = activeBound.current;
    const stream = new EventSource(`/api/v1/app/agent-tasks/${encodeURIComponent(id)}/events`, { withCredentials: true });
    const update = (event: MessageEvent<string>) => {
      if (!lease.isCurrent() || originalBound !== activeBound.current) { stream.close(); return; }
      try {
        const notice = agentTaskNoticeSchema.parse(JSON.parse(event.data));
        if (notice.taskId !== id) return;
        if (notice.kind === "scope_revoked") {
          stream.close(); retireAuthority(); setProblem("Task authority changed. Refresh the current view before continuing.");
        } else if (!pendingRequest.current) void refreshCurrent.current();
      } catch { stream.close(); }
    };
    for (const event of ["message", "task", "changed", "scope_revoked", "resync_required"]) stream.addEventListener(event, update);
    return () => stream.close();
  }, [task?.executionTaskId, context.scopeRevision, context.identity.actorId, context.transport.realm, selectedTarget]);
  useEffect(() => { editGoal(""); editAnswer(""); setTask(undefined); setTasks([]); setProblem(""); }, [context.identity.actorId, context.transport.realm, selectedTarget]);
  const selectTarget = (value: string) => { setSelectedTarget(value); selected.current = value; setTask(undefined); setTasks([]); setUncertain(false); void refresh(); };
  const run = async (action: (lease: ContextLease, signal: AbortSignal) => Promise<AdministrationTask>, originalId?: string, clearGoalVersion?: number, clearAnswerVersion?: number) => {
    if (pendingRequest.current) return;
    const lease = current.current.operations.capture(), controller = new AbortController(), originalBound = activeBound.current, version = ++mutationVersion.current;
    ++readVersion.current; requests.current.add(controller); pendingRequest.current = true; setPending(true); setLoading(false); setProblem("");
    try {
      let result = await action(lease, controller.signal);
      if (controller.signal.aborted || !lease.isCurrent() || originalBound !== activeBound.current || version !== mutationVersion.current) return;
      // A transport reply can arrive after authority changes. Deliver only a
      // fresh protected read of the original task, without repeating its effect.
      result = await api.task(lease, result.id, controller.signal);
      if (controller.signal.aborted || !lease.isCurrent() || originalBound !== activeBound.current || version !== mutationVersion.current) return;
      if (result.ownerActorId !== current.current.identity.actorId || targetKey(result.authorityTarget) !== selected.current) throw new StaleContextError();
      ++readVersion.current; originalRequests.delete(originalBound); setUncertain(false); setTask(result); taskId.current = result.id;
      setTasks(previous => [result, ...previous.filter(item => item.id !== result.id)].slice(0, 20));
      if (clearGoalVersion === goalVersion.current) editGoal("");
      if (clearAnswerVersion === answerVersion.current) editAnswer("");
    } catch (error) {
      if (originalId && !(error instanceof RequestError)) originalRequests.set(originalBound, originalId);
      if (!controller.signal.aborted && lease.isCurrent() && originalBound === activeBound.current && version === mutationVersion.current) failure(error, originalId);
    } finally { requests.current.delete(controller); if (!controller.signal.aborted && lease.isCurrent() && originalBound === activeBound.current && version === mutationVersion.current) { pendingRequest.current = false; setPending(false); } }
  };
  const requestPlan = async () => {
    if (!installationId || !goal.trim()) return;
    const requestId = crypto.randomUUID(), input = { requestId, installationId, goal: goal.trim() }, version = goalVersion.current;
    await run((lease, signal) => api.create(lease, input, signal), requestId, version);
  };
  const answerQuestion = async () => {
    if (!task?.question || !answer.trim()) return;
    const input = { requestId: crypto.randomUUID(), expectedRevision: task.revision, questionId: task.question.id, answer: answer.trim() }, version = answerVersion.current;
    await run((lease, signal) => api.answer(lease, task.id, input, signal), undefined, undefined, version);
  };
  const approve = async () => {
    if (!task?.planDigest) return;
    const input = { requestId: crypto.randomUUID(), expectedRevision: task.revision, planDigest: task.planDigest };
    await run((lease, signal) => api.approve(lease, task.id, input, signal));
  };
  const execute = async (secrets: { stepId: string; password: string }[]) => { if (task?.planDigest) await run((lease, signal) => api.execute(lease, task.id, { expectedRevision: task.revision, planDigest: task.planDigest!, secrets }, signal)); };
  const inspect = async (id: string) => { setTask(undefined); editAnswer(""); await run((lease, signal) => api.task(lease, id, signal)); };
  const recover = async () => {
    const originalId = originalRequests.get(activeBound.current);
    if (originalId) await run((lease, signal) => api.recover(lease, originalId, signal), originalId);
    else if (task) await inspect(task.id);
    else await refresh();
  };
  const stop = async () => {
    if (!task || stopping) return;
    ++mutationVersion.current; ++readVersion.current;
    for (const request of requests.current) request.abort();
    const lease = current.current.operations.capture(), controller = new AbortController(), originalBound = activeBound.current, originalTask = task;
    requests.current.add(controller); pendingRequest.current = true; setPending(true); setStopping(true);
    try {
      const latest = await api.task(lease, originalTask.id, controller.signal);
      await api.stop(lease, originalTask.id, { requestId: crypto.randomUUID(), expectedRevision: latest.revision }, controller.signal);
      if (lease.isCurrent() && !controller.signal.aborted && originalBound === activeBound.current) { setTask(undefined); setTasks(previous => previous.filter(item => item.id !== originalTask.id)); setProblem("The task was stopped. Its committed actions remain in the audit history."); }
    } catch (error) { if (lease.isCurrent() && !controller.signal.aborted && originalBound === activeBound.current) failure(error); }
    finally { requests.current.delete(controller); if (lease.isCurrent() && !controller.signal.aborted && originalBound === activeBound.current) { pendingRequest.current = false; setPending(false); setStopping(false); } }
  };
  return { goal, answer, targetKey: selectedTarget, targets, installationId, modelConfigured, loading, pending, stopping, problem, task, tasks, uncertain, inspection, editGoal, editAnswer, selectTarget, requestPlan, answerQuestion, approve, execute, stop, refresh, recover, inspect };
}
