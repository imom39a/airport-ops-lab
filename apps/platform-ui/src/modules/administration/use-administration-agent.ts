import { useEffect, useRef, useState } from "react";
import type { AgentAuthorityTarget, AdministrationTask, ProductAdministrationContext } from "@airline/contracts";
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
  current.current = context; selected.current = selectedTarget; taskId.current = task?.id;
  const bound = `${context.transport.realm}:${context.identity.actorId}:${selectedTarget}`;
  const activeBound = useRef(bound); activeBound.current = bound;
  const api = administrationAgentApi(context.transport), readonlyApi = administrationApi(context.transport);
  const editGoal = (value: string) => { goalVersion.current++; setGoal(value); }, editAnswer = (value: string) => { answerVersion.current++; setAnswer(value); };
  const failure = (error: unknown, originalId?: string) => {
    if (error instanceof StaleContextError) return;
    if (error instanceof RequestError && [401, 403, 404].includes(error.status)) {
      setTask(undefined); setTasks([]); setInspection(undefined); setInstallationId(undefined);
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
      ...data.workspaces.filter(workspace => workspace.role === "administrator").map(workspace => ({ value: targetKey({ kind: "workspace", tenantId: workspace.tenantId, workspaceId: workspace.id }), label: `${workspace.name} · workspace administration` })),
    ];
    const actual = nextTargets.some(target => target.value === chosen) ? chosen : nextTargets[0]?.value ?? "";
    const [catalog, saved] = await Promise.all([actual ? api.catalog(lease, JSON.parse(actual), signal) : undefined, api.list(lease, signal)]);
    if (signal.aborted || !lease.isCurrent() || version !== readVersion.current) return;
    setInspection(data); setTargets(nextTargets); setSelectedTarget(actual);
    const installation = catalog?.catalog.installations.find(item => item.profileId === "administration.v1" && item.enabled);
    const permitted = !!catalog?.catalog.permissions.includes("ai.tasks.create") && catalog.catalog.permissions.includes("ai.admin.read");
    setInstallationId(permitted ? installation?.id : undefined); setModelConfigured(catalog?.modelConfigured ?? false);
    const visible = saved.tasks.filter(item => targetKey(item.authorityTarget) === actual);
    setTasks(visible);
    if (taskId.current) setTask(visible.find(item => item.id === taskId.current));
    setUncertain(originalRequests.has(`${current.current.transport.realm}:${current.current.identity.actorId}:${actual}`));
  };
  const refresh = async () => {
    const lease = current.current.operations.capture(), controller = new AbortController(), originalBound = activeBound.current;
    requests.current.add(controller); setLoading(true);
    try { await read(lease, controller.signal); }
    catch (error) { if (!controller.signal.aborted && lease.isCurrent() && originalBound === activeBound.current) failure(error); }
    finally { requests.current.delete(controller); if (!controller.signal.aborted && lease.isCurrent()) setLoading(false); }
  };
  useEffect(() => {
    ++mutationVersion.current; setPending(false); setStopping(false); setTask(undefined); setTasks([]); setInspection(undefined); setInstallationId(undefined); setProblem("");
    void refresh();
    return () => { ++readVersion.current; for (const request of requests.current) request.abort(); requests.current.clear(); };
  }, [context.scopeRevision, context.identity.actorId, context.transport.realm]);
  useEffect(() => { editGoal(""); editAnswer(""); setTask(undefined); setTasks([]); setProblem(""); }, [context.identity.actorId, context.transport.realm, selectedTarget]);
  const selectTarget = (value: string) => { setSelectedTarget(value); selected.current = value; setTask(undefined); setTasks([]); setUncertain(false); void refresh(); };
  const run = async (action: (lease: ContextLease, signal: AbortSignal) => Promise<AdministrationTask>, originalId?: string, clearGoalVersion?: number, clearAnswerVersion?: number) => {
    if (pending) return;
    const lease = current.current.operations.capture(), controller = new AbortController(), originalBound = activeBound.current, version = ++mutationVersion.current;
    requests.current.add(controller); setPending(true); setProblem("");
    try {
      const result = await action(lease, controller.signal);
      if (controller.signal.aborted || !lease.isCurrent() || originalBound !== activeBound.current || version !== mutationVersion.current) return;
      if (result.ownerActorId !== current.current.identity.actorId || targetKey(result.authorityTarget) !== selected.current) throw new StaleContextError();
      originalRequests.delete(originalBound); setUncertain(false); setTask(result); taskId.current = result.id;
      setTasks(previous => [result, ...previous.filter(item => item.id !== result.id)].slice(0, 20));
      if (clearGoalVersion === goalVersion.current) editGoal("");
      if (clearAnswerVersion === answerVersion.current) editAnswer("");
    } catch (error) {
      if (originalId && !(error instanceof RequestError)) originalRequests.set(originalBound, originalId);
      if (!controller.signal.aborted && lease.isCurrent() && originalBound === activeBound.current && version === mutationVersion.current) failure(error, originalId);
    } finally { requests.current.delete(controller); if (!controller.signal.aborted && lease.isCurrent() && originalBound === activeBound.current && version === mutationVersion.current) setPending(false); }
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
    requests.current.add(controller); setPending(true); setStopping(true);
    try {
      const latest = await api.task(lease, originalTask.id, controller.signal);
      await api.stop(lease, originalTask.id, { requestId: crypto.randomUUID(), expectedRevision: latest.revision }, controller.signal);
      if (lease.isCurrent() && !controller.signal.aborted && originalBound === activeBound.current) { setTask(undefined); setTasks(previous => previous.filter(item => item.id !== originalTask.id)); setProblem("The task was stopped. Its committed receipts remain in saved tasks when current access permits inspection."); }
    } catch (error) { if (lease.isCurrent() && !controller.signal.aborted && originalBound === activeBound.current) failure(error); }
    finally { requests.current.delete(controller); if (lease.isCurrent() && !controller.signal.aborted && originalBound === activeBound.current) { setPending(false); setStopping(false); } }
  };
  return { goal, answer, targetKey: selectedTarget, targets, installationId, modelConfigured, loading, pending, stopping, problem, task, tasks, uncertain, inspection, editGoal, editAnswer, selectTarget, requestPlan, answerQuestion, approve, execute, stop, refresh, recover, inspect };
}
