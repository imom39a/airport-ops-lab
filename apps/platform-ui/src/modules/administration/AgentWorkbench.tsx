import { useEffect, useRef } from "react";
import { Button, Disclosure, FormField, Input, Notice, Panel, Select, Spinner, StatusBadge, Table, Textarea } from "@airline/ui";
import type { AdministrationTask, AgentAuthorityTarget } from "@airline/contracts";
import styles from "./Administration.module.css";

export interface AgentWorkbenchModel {
  goal: string; answer: string; targetKey: string; targets: { value: string; label: string }[];
  installationId?: string; modelConfigured: boolean; loading: boolean; pending: boolean; stopping?: boolean; problem: string;
  task?: AdministrationTask; tasks: AdministrationTask[]; uncertain: boolean;
  editGoal(value: string): void; editAnswer(value: string): void; selectTarget(value: string): void;
  requestPlan(): Promise<void>; answerQuestion(): Promise<void>; approve(): Promise<void>;
  execute(secrets: { stepId: string; password: string }[]): Promise<void>; stop(): Promise<void>;
  refresh(): Promise<void>; recover(): Promise<void>; inspect(id: string): Promise<void>;
}
function targetLabel(target: AgentAuthorityTarget) { return target.kind === "platform" ? "Platform Administration" : target.kind === "tenant" ? `Tenant ${target.tenantId}` : `Workspace ${target.workspaceId}`; }
function statusLabel(task: AdministrationTask) { return { planning: "Planning", "needs-input": "Agent needs your reply", "awaiting-approval": "Plan ready for review", "needs-secret": "Secure input required", ready: "Approved · ready to execute", running: "Agent executing", completed: "Completed", blocked: "Stopped by an authority or input check", stopped: "Stopped by you" }[task.status]; }
export function AgentWorkbench({ model }: { model: AgentWorkbenchModel }) {
  const secureInputs = useRef(new Map<string, HTMLInputElement>()), task = model.task;
  const clearSecrets = () => { for (const input of secureInputs.current.values()) input.value = ""; };
  useEffect(() => { clearSecrets(); return clearSecrets; }, [model.targetKey, task?.id, task?.status]);
  const execute = () => {
    const secrets = [...secureInputs.current].map(([stepId, input]) => ({ stepId, password: input.value }));
    clearSecrets(); void model.execute(secrets);
  };
  const pendingSecrets = task?.steps.filter(step => step.needsSecret && !task.receipts.some(receipt => receipt.stepId === step.id)) ?? [];
  return <div className={styles.agentWorkbench}>
    <Panel title="Administration agent" description="Describe the outcome. The agent resolves the targets, asks for missing details, and prepares the actions for your approval.">
      {model.loading && <Spinner label="Loading agent access" />}
      {!model.loading && !model.installationId && <Notice title="AI authority required">An enabled Administration installation and an explicit AI execution grant are required for this scope. A deployment administrator can bootstrap them through the offline authorization command.</Notice>}
      {!model.modelConfigured && <Notice tone="warning" title="Model connection unavailable">The deployment administrator must configure the OpenRouter connection before the agent can plan a task.</Notice>}
      <form className={styles.form} onSubmit={event => { event.preventDefault(); void model.requestPlan(); }}>
        <FormField id="agent-authority-target" label="Agent authority scope">{props => <Select {...props} value={model.targetKey || undefined} options={model.targets} onValueChange={model.selectTarget} disabled={model.pending || !model.targets.length} placeholder="Choose an available scope" />}</FormField>
        <FormField id="administration-goal" label="What should the agent do?" hint="For example: Create Avery, add them to Example Air, and give them airport-agent access to Departure practice. Keep passwords out of your request.">{props => <Textarea {...props} rows={4} value={model.goal} onChange={event => model.editGoal(event.target.value)} required maxLength={1000} />}</FormField>
        <Button type="submit" disabled={model.pending || !model.installationId || !model.modelConfigured || !model.goal.trim()}>{model.pending ? "Working…" : "Ask agent"}</Button>
      </form>
    </Panel>
    {model.problem && <Notice tone="warning" title="Agent update">{model.problem}</Notice>}
    {model.uncertain && <Notice tone="warning" title="Response not confirmed"><p>Recover the original saved task to inspect its status and receipts before continuing.</p><Button variant="secondary" disabled={model.pending} onClick={() => void model.recover()}>Recover original request</Button></Notice>}
    {task && <Panel title="Current task" description={task.goal}>
      <div className={styles.accountActions}><StatusBadge tone={task.status === "completed" ? "success" : task.status === "blocked" ? "warning" : "neutral"}>{statusLabel(task)}</StatusBadge><span className={styles.hint}>{targetLabel(task.authorityTarget)}</span><Button variant="secondary" onClick={() => void model.refresh()} disabled={model.pending}>Refresh status</Button>{!["completed", "stopped"].includes(task.status) && <Button variant="secondary" onClick={() => { clearSecrets(); void model.stop(); }} disabled={model.stopping}>Stop task</Button>}</div>
      {task.problem && <Notice tone="warning" title="Task status">{task.problem}</Notice>}
      {task.status === "needs-input" && task.question && <form className={styles.form} onSubmit={event => { event.preventDefault(); void model.answerQuestion(); }}>
        <FormField id="administration-agent-answer" label={task.question.prompt}>{props => task.question!.choices.length ? <Select {...props} value={model.answer || undefined} options={task.question!.choices.map(choice => ({ value: choice.value, label: choice.label }))} onValueChange={model.editAnswer} placeholder="Choose the exact answer" disabled={model.pending} /> : <Input {...props} value={model.answer} onChange={event => model.editAnswer(event.target.value)} autoComplete="off" required maxLength={254} />}</FormField>
        <Button type="submit" disabled={model.pending || !model.answer.trim()}>Reply to agent</Button>
      </form>}
      {task.steps.length > 0 && <Table caption="Agent action plan"><thead><tr><th scope="col">Step</th><th scope="col">Planned action</th><th scope="col">Result</th></tr></thead><tbody>{task.steps.map((step, index) => <tr key={step.id}><td>{index + 1}</td><td><p>{step.label}</p><Disclosure summary="Exact approved targets and values"><pre className={styles.identifier}>{JSON.stringify(step.operation, null, 2)}</pre></Disclosure></td><td>{task.receipts.some(receipt => receipt.stepId === step.id) ? <StatusBadge tone="success">Committed</StatusBadge> : "Pending"}</td></tr>)}</tbody></Table>}
      {task.status === "awaiting-approval" && <div className={styles.accountActions}><Button disabled={model.pending} onClick={() => void model.approve()}>Approve {task.steps.length} {task.steps.length === 1 ? "action" : "actions"}</Button><p className={styles.hint}>Approval applies to these exact steps and targets. The agent checks current authority again before each action.</p></div>}
      {task.status === "needs-secret" && <form className={styles.form} onSubmit={event => { event.preventDefault(); execute(); }}>
        <Notice title="Secure input">The agent needs this credential to finish the approved task. It goes directly to the account service and stays out of the model, task history, and receipts.</Notice>
        {pendingSecrets.map(step => <FormField key={step.id} id={`agent-secret-${step.id}`} label={step.operation.tool === "admin.account.create" ? `Initial password for ${step.operation.account.name}` : "New account password"} hint="Use 12–128 characters.">{props => <Input {...props} type="password" ref={input => { if (input) secureInputs.current.set(step.id, input); else secureInputs.current.delete(step.id); }} autoComplete="new-password" required minLength={12} maxLength={128} />}</FormField>)}
        <Button type="submit" disabled={model.pending}>Execute approved task</Button>
      </form>}
      {task.status === "ready" && <Button disabled={model.pending} onClick={() => void model.execute([])}>{task.receipts.length ? "Resume remaining actions" : "Execute approved task"}</Button>}
      {task.status === "running" && <Spinner label="The agent is executing approved actions" />}
      {!!task.discovery.length && <Table caption="Agent discovery results"><thead><tr><th scope="col">Employee</th><th scope="col">Username</th><th scope="col">Status</th></tr></thead><tbody>{task.discovery.map(account => <tr key={account.actorId}><td>{account.name}<p className={styles.hint}>{account.email}</p></td><td>{account.username}</td><td>{account.enabled ? "Enabled" : "Disabled"}</td></tr>)}</tbody></Table>}
      {!!task.receipts.length && <Panel title="Committed receipts" description="Each receipt records one committed action. Recovering this task does not repeat it."><Table caption="Agent receipts"><thead><tr><th scope="col">Action</th><th scope="col">Attribution</th><th scope="col">Committed</th></tr></thead><tbody>{task.receipts.map(receipt => <tr key={receipt.stepId}><td>{receipt.summary}<p className={styles.identifier}>{receipt.resourceId}</p></td><td><p>Administration agent</p><Disclosure summary="Audit identities"><p className={styles.identifier}>Agent: {receipt.agentActorId}</p><p className={styles.identifier}>Delegated by: {receipt.delegatorActorId}</p><p className={styles.identifier}>Approved by: {receipt.approverActorId}</p><p className={styles.identifier}>Mandate: {receipt.mandateId}</p></Disclosure></td><td>{new Date(receipt.committedAt).toLocaleString()}</td></tr>)}</tbody></Table></Panel>}
    </Panel>}
    <Panel title="Saved tasks" description="Inspect an original task and its committed receipts. Current access still applies."><Button variant="secondary" disabled={model.pending || model.loading} onClick={() => void model.refresh()}>Refresh saved tasks</Button>{model.tasks.length ? <Table caption="Saved Administration tasks"><thead><tr><th scope="col">Request</th><th scope="col">Status</th><th scope="col">Inspect</th></tr></thead><tbody>{model.tasks.map(saved => <tr key={saved.id}><td>{saved.goal}</td><td>{statusLabel(saved)}</td><td><Button variant="secondary" disabled={model.pending} onClick={() => void model.inspect(saved.id)}>View task</Button></td></tr>)}</tbody></Table> : <p className={styles.hint}>No saved tasks for this scope.</p>}</Panel>
  </div>;
}
