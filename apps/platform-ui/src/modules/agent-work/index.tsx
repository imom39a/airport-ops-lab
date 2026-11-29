import { useNavigate, useParams } from "react-router";
import { Button, Notice, Panel, Table, useDeveloperMode } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import { gateWorkbenchPresenters, useGateAgentHandoff } from "../gate";
import { useAgentTasks } from "./use-agent-tasks";
import { TaskWorkbench, agentStatusLabel, agentTaskStatusLabel } from "./TaskWorkbench";
import styles from "./TaskWorkbench.module.css";

export { TaskWorkbench, agentTaskStatusLabel, type AgentWorkbenchPresenters, type AgentReviewPresenterProps, type AgentRenewalPresenterProps, type AgentMandateRenewal, type TaskWorkbenchModel } from "./TaskWorkbench";
export { AgentTaskController, type AgentTaskFrame } from "./controller";
export { useAgentTasks, type AgentClientContext } from "./use-agent-tasks";
export { agentTaskApi, resolveAgentTaskScope } from "./api";
export type { AgentTaskApi } from "./api";
export { createAgentTransport } from "./transport";
export { ActionOriginals, ActionOriginalsHost } from "./ActionOriginals";

export default function AgentWork() {
  const context = useModuleContext(), navigate = useNavigate(), route = useParams()["*"] ?? "", parts = route.split("/");
  const taskId = parts.length === 2 && parts[0] === "tasks" && /^[a-f\d-]{36}$/i.test(parts[1]!) ? parts[1] : undefined;
  const { model, controller } = useAgentTasks({ actorId: context.actorId, contextKey: context.contextKey, capture: () => context.operations.capture(), storage: context.featureStorage, refreshAccess: context.refreshAccess }, { kind: "workspace", tenantId: context.workspace.tenantId, workspaceId: context.workspace.id }, taskId);
  const handoff = useGateAgentHandoff(), developer = useDeveloperMode();
  const root = `/workspaces/${encodeURIComponent(context.workspace.id)}/agent-work`;
  if (route && !taskId) return <Notice title="This task is not open">Open the task from your AI tasks list.</Notice>;
  return <section className={styles.workbench}><div className={styles.actions}><h1>AI tasks</h1>{taskId && <Button variant="secondary" onClick={() => navigate(root)}>Back to AI tasks</Button>}</div>
    <p>Work you delegated to AI, and the plans waiting for your decision.</p>
    {handoff.problem && <Notice tone="warning" title="Native handoff unavailable">{handoff.problem}</Notice>}
    {!taskId && <Panel title="Your tasks" description="Tasks you can see in this workspace." actions={<Button variant="secondary" disabled={model.frame.loading || model.frame.pending} onClick={model.refresh}>Refresh inbox</Button>}>
      {model.frame.tasks.length ? <Table caption="Authorized AI tasks"><thead><tr><th scope="col">Goal</th><th scope="col">State</th><th scope="col">Open</th></tr></thead><tbody>{model.frame.tasks.map(task => <tr key={task.taskId}><td>{task.goal}</td><td>{agentStatusLabel(task.status, developer)}</td><td><Button variant="secondary" onClick={() => navigate(`${root}/tasks/${encodeURIComponent(task.taskId)}`)}>View task</Button></td></tr>)}</tbody></Table> : !model.frame.loading && !model.frame.stale && <p>You have no AI tasks.</p>}
    </Panel>}
    <TaskWorkbench model={model} presenters={gateWorkbenchPresenters(handoff.openNative)} />
    {!taskId && model.frame.task && <Button variant="secondary" onClick={() => navigate(`${root}/tasks/${encodeURIComponent(model.frame.task!.taskId)}`)}>Open recovered task</Button>}
  </section>;
}
