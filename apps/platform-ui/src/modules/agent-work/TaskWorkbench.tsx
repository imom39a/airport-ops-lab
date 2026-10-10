import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AgentTaskArtifact, AgentTaskControl, AgentTaskProposal, AgentTaskView, AgentTypedValue } from "@airline/contracts";
import { Button, Disclosure, FormField, Notice, Panel, Spinner, StatusBadge, Table, Tabs, TabsContent, TabsList, TabsTrigger, Textarea } from "@airline/ui";
import type { AgentTaskFrame } from "./controller";
import styles from "./TaskWorkbench.module.css";

type TaskPayload = AgentTypedValue["payload"];
type TaskPlan = AgentTaskView["plans"][number];
export type AgentMandateRenewal = Omit<Extract<AgentTaskControl, { action: "renew" }>, "action" | "contractVersion" | "requestId" | "expectedRevision" | "expectedMandateRevision" | "expectedRecipeInputRevision">;
export interface AgentRenewalPresenterProps {
  task: AgentTaskView; permissions: readonly string[]; disabled: boolean; submit(input: AgentMandateRenewal): void;
}
export interface AgentReviewPresenterProps {
  task: AgentTaskView; request: AgentTaskView["reviewRequests"][number];
  note: string; editNote(value: string): void; disabled: boolean; submit(payload: TaskPayload): void;
}
export interface AgentWorkbenchPresenters {
  scope?(task: AgentTaskView): ReactNode;
  reviews?: readonly { typeId: string; version: number; render(props: AgentReviewPresenterProps): ReactNode }[];
  proposals?: readonly { typeId: string; version: number; validate?(payload: TaskPayload): boolean; render(proposal: AgentTaskProposal, task: AgentTaskView): ReactNode }[];
  plans?: readonly { typeId: string; version: number; validate(payload: TaskPayload): boolean; render(plan: TaskPlan, task: AgentTaskView): ReactNode }[];
  renewals?: readonly { recipeId: string; recipeVersion: number; render(props: AgentRenewalPresenterProps): ReactNode }[];
  artifacts?: readonly { typeId: string; version: number; render(artifact: AgentTaskArtifact, task: AgentTaskView): ReactNode }[];
  inputs?: readonly { typeId: string; version: number; render(props: { task: AgentTaskView; request: AgentTaskView["inputRequests"][number]; disabled: boolean; submit(payload: TaskPayload): void }): ReactNode }[];
}
export interface TaskWorkbenchModel {
  frame: AgentTaskFrame;
  refresh(): void; recover(): void; abandonOriginal(): void;
  control(action: "pause" | "cancel" | "resume"): void;
  renew(input: AgentMandateRenewal): void;
  review(request: AgentTaskView["reviewRequests"][number], payload: TaskPayload): void;
  decision(proposal: AgentTaskProposal, decision: "approve" | "reject"): void;
  input(request: AgentTaskView["inputRequests"][number], payload: TaskPayload): void;
  editReviewNote(value: string): void; editInput(value: string): void;
}
export const agentTaskStatusLabel: Record<AgentTaskView["status"], string> = {
  queued: "Waiting to start", running: "Working", waiting_input: "Needs your input", waiting_approval: "Review a proposed change",
  waiting_source: "Waiting for evidence", reconciling: "Checking the original outcome", suspended: "Work suspended",
  completed: "Bounded task complete", partial: "Some work needs handoff", failed: "Task could not finish", canceled: "Task stopped",
};
const targetLabel = (task: AgentTaskView) => task.authorityTarget.kind === "platform" ? "Platform" : task.authorityTarget.kind === "tenant" ? `Tenant ${task.authorityTarget.tenantId}` : `Workspace ${task.authorityTarget.workspaceId}`;
function ReceiptAccounting({ task }: { task: AgentTaskView }) {
  return task.actions.length ? <Panel title="Action outcomes" description="Approval and progress do not establish an effect. These states come from the retained action records."><Table caption="Agent action accounting"><thead><tr><th scope="col">Action</th><th scope="col">Outcome</th><th scope="col">Attribution</th></tr></thead><tbody>{task.actions.map(action => <tr key={action.id}><td>{action.toolId}<Disclosure summary="Original identities"><p className={styles.identifier}>Action {action.id}</p><p className={styles.identifier}>Operation {action.operationId}</p></Disclosure></td><td>{action.state === "committed" ? "Committed receipt retained" : action.state === "effect_unknown" ? "Outcome unknown" : action.state.replaceAll("_", " ")}</td><td><span>AI agent</span><Disclosure summary="Delegation and approval"><p className={styles.identifier}>Agent {action.execution.agentActorId}</p><p className={styles.identifier}>Delegated by {action.execution.delegatorActorId}</p><p className={styles.identifier}>Approved by {action.execution.approverActorId}</p></Disclosure></td></tr>)}</tbody></Table></Panel> : null;
}
export function TaskWorkbench({ model, presenters = {}, compact = false }: { model: TaskWorkbenchModel; presenters?: AgentWorkbenchPresenters; compact?: boolean }) {
  const { frame } = model, task = frame.task, heading = useRef<HTMLElement>(null);
  const [clock, setClock] = useState(Date.now), now = Math.max(clock, Date.now());
  const disabled = frame.pending || frame.stale || !!frame.original || !!task && Date.parse(task.mandate.expiresAt) <= now;
  useEffect(() => {
    if (!task) return;
    const next = [task.mandate.expiresAt, ...task.proposals.map(item => item.expiresAt), ...task.plans.map(item => item.expiresAt), ...task.reviewRequests.map(item => item.expiresAt)].map(Date.parse).filter(time => time > Date.now()).sort((a, b) => a - b)[0];
    if (!next) return;
    const timer = window.setTimeout(() => setClock(Date.now()), Math.min(next - Date.now() + 1, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [task, clock]);
  useEffect(() => { if (!compact && task) heading.current?.focus(); }, [compact, task?.taskId]);
  return <section className={styles.workbench} aria-label="AI task workbench">
    {frame.loading && <Spinner label="Confirming current AI work" />}
    {frame.problem && <Notice tone={frame.stale ? "warning" : "neutral"} title={frame.original ? "Original request needs confirmation" : "AI work update"}>{frame.problem}</Notice>}
    {frame.original && <Notice tone="warning" title="Recover the original request">This saved request must be resolved before another action. No task details or review notes are stored in the browser.<div className={styles.actions}><Button variant="secondary" disabled={frame.pending} onClick={model.recover}>Check original request</Button><Button variant="secondary" disabled={frame.pending} onClick={model.abandonOriginal}>Abandon if not admitted</Button></div></Notice>}
    {task ? <>
      <Panel title={`AI task · ${task.profileId}`} ref={heading} tabIndex={-1} actions={<div className={styles.actions}><Button variant="secondary" disabled={frame.pending || frame.loading} onClick={model.refresh}>Refresh task</Button>{task.allowedActions.includes("pause") && <Button variant="secondary" disabled={frame.pending || !!frame.original} onClick={() => model.control("pause")}>Pause task</Button>}{task.allowedActions.includes("cancel") && <Button variant="danger" disabled={frame.pending || !!frame.original} onClick={() => model.control("cancel")}>Stop task</Button>}</div>}>
        <div className={styles.status}><StatusBadge tone={task.status === "completed" ? "success" : task.status === "failed" ? "danger" : "neutral"}>{agentTaskStatusLabel[task.status]}</StatusBadge>{task.stopRequested && <StatusBadge tone="warning">Stopping new work</StatusBadge>}<span>{task.mode === "resolve" ? "Reviewed resolution" : "Investigation"}</span></div>
        <p>{task.goal}</p>
        {presenters.scope?.(task) ?? <p>{targetLabel(task)}</p>}
        <p className={styles.secondary}>Mandate ends {new Date(task.mandate.expiresAt).toLocaleString()}.</p>
        {task.attentionReason && <Notice title="Next step">{task.attentionReason}</Notice>}
        {task.allowedActions.includes("resume") && <Button disabled={disabled} onClick={() => model.control("resume")}>Resume with current mandate</Button>}
        <Disclosure summary="Task and authority identities"><dl className={styles.facts}><div><dt>Task</dt><dd>{task.taskId}</dd></div><div><dt>Human owner</dt><dd>{task.ownerActorId}</dd></div><div><dt>Agent delegate</dt><dd>{task.agentActorId}</dd></div><div><dt>Target</dt><dd>{targetLabel(task)}</dd></div><div><dt>Task revision</dt><dd>{task.revision} · generation {task.generation}</dd></div></dl></Disclosure>
        {task.allowedActions.includes("renew") && <Disclosure summary="Renew task mandate">{presenters.renewals?.find(item => item.recipeId === task.recipeId && item.recipeVersion === task.recipeVersion)?.render({ task, permissions: frame.catalog?.permissions ?? [], disabled: frame.pending || frame.stale || !!frame.original, submit: model.renew }) ?? <Notice title="Mandate form unavailable">This recipe has no installed renewal form. Its authority cannot be expanded from a text reply.</Notice>}</Disclosure>}
      </Panel>
      <Tabs defaultValue="activity"><TabsList aria-label="AI task sections"><TabsTrigger value="activity">Activity</TabsTrigger><TabsTrigger value="evidence">Evidence</TabsTrigger><TabsTrigger value="result">Result</TabsTrigger></TabsList>
        <TabsContent value="activity"><div className={styles.workbench}>
          {(task.status === "queued" || task.status === "running" || task.status === "reconciling") && <Spinner label={agentTaskStatusLabel[task.status]} />}
          {task.reviewRequests.map(request => {
            const presenter = presenters.reviews?.find(item => item.typeId === request.reviewTypeId && item.version === request.reviewVersion);
            return <Panel key={request.id} title={request.label} description="Staff review records your judgment. Exact change approval follows separately.">{presenter ? presenter.render({ task, request, note: frame.reviewNote, editNote: model.editReviewNote, disabled: disabled || Date.parse(request.expiresAt) <= now || !task.allowedActions.includes("review"), submit: payload => model.review(request, payload) }) : <Notice title="Review form unavailable">This review type or version has no installed presentation. No review can be submitted here.</Notice>}</Panel>;
          })}
          {task.inputRequests.map(request => {
            const presenter = presenters.inputs?.find(item => item.typeId === request.inputTypeId && item.version === request.inputVersion);
            return <Panel key={request.id} title={request.label}>{presenter ? presenter.render({ task, request, disabled: disabled || !task.allowedActions.includes("input"), submit: payload => model.input(request, payload) }) : request.inputTypeId === "agent.clarification" && request.inputVersion === 1 ? <form className={styles.form} onSubmit={event => { event.preventDefault(); model.input(request, { text: frame.inputText }); }}><FormField id={`agent-input-${request.id}`} label="Your response">{props => <Textarea {...props} value={frame.inputText} onChange={event => model.editInput(event.target.value)} required maxLength={4_000} rows={3} />}</FormField><Button type="submit" disabled={disabled || !task.allowedActions.includes("input") || !frame.inputText.trim()}>Send response</Button></form> : <Notice title="Input form unavailable">This input type or version is unavailable. A text reply cannot satisfy it.</Notice>}</Panel>;
          })}
          {task.plans.map(plan => {
            const presenter = presenters.plans?.find(item => item.typeId === plan.presentation.typeId && item.version === plan.presentation.version);
            const steps = plan.proposalIds.map(id => task.proposals.find(proposal => proposal.id === id));
            const first = steps[0], exact = plan.generation === task.generation && plan.mandateId === task.mandate.id && plan.mandateRevision === task.mandate.revision && plan.recipeInputRevision === task.recipeInputRevision && new Set(plan.proposalIds).size === plan.proposalIds.length && steps.every((step, index) => step && step.taskId === task.taskId && step.planId === plan.id && step.planOrdinal === index + 1 && step.generation === plan.generation && step.mandateId === plan.mandateId && step.mandateRevision === plan.mandateRevision && step.state === "prepared" && Date.parse(step.expiresAt) > now);
            const actionable = exact && plan.state === "prepared" && !!presenter?.validate(plan.presentation.payload) && Date.parse(plan.expiresAt) > now && !disabled;
            return <Panel key={plan.id} title="Exact ordered plan"><p>Approve all listed steps together. Individual steps cannot be approved separately.</p>{presenter ? presenter.render(plan, task) : <Notice title="Plan presentation unavailable">This compound plan has no installed presentation. No step can be approved here.</Notice>}<StatusBadge>{plan.state === "approved" ? "Approved; outcomes pending" : plan.state}</StatusBadge><div className={styles.actions}>{task.allowedActions.includes("approve") && <Button disabled={!actionable} onClick={() => { if (first) model.decision(first, "approve"); }}>Approve exact plan</Button>}{task.allowedActions.includes("reject") && <Button variant="secondary" disabled={!actionable} onClick={() => { if (first) model.decision(first, "reject"); }}>Reject proposed plan</Button>}</div></Panel>;
          })}
          {task.proposals.map(proposal => {
            const presenter = presenters.proposals?.find(item => item.typeId === proposal.presentation.typeId && item.version === proposal.presentation.version);
            const expired = Date.parse(proposal.expiresAt) <= now;
            const actionable = !proposal.planId && proposal.state === "prepared" && !!presenter && (!presenter.validate || presenter.validate(proposal.presentation.payload)) && !expired && !disabled;
            return <Panel key={proposal.id} title={proposal.planId ? `Ordered plan step ${proposal.planOrdinal ?? ""}` : "Exact proposed change"}><StatusBadge>{proposal.state === "prepared" && expired ? "Expired; refresh proposal" : proposal.state === "approved" ? "Approved; outcome pending" : proposal.state === "consumed" ? "Original action accounted for" : proposal.state === "invalidated" ? "Proposal changed" : proposal.state}</StatusBadge>{presenter ? presenter.render(proposal, task) : <Notice title="Proposal presentation unavailable">This proposal version has no installed renderer. Refresh or use the native workflow.</Notice>}<p className={styles.secondary}>Proposal expires {new Date(proposal.expiresAt).toLocaleString()}.</p>{proposal.planId ? <p className={styles.secondary}>This step belongs to the exact ordered plan above.</p> : <div className={styles.actions}>{task.allowedActions.includes("approve") && <Button disabled={!actionable} onClick={() => model.decision(proposal, "approve")}>Approve exact change</Button>}{task.allowedActions.includes("reject") && <Button variant="secondary" disabled={!actionable} onClick={() => model.decision(proposal, "reject")}>Reject proposed change</Button>}</div>}</Panel>;
          })}
          {!task.reviewRequests.length && !task.inputRequests.length && !task.proposals.length && <p className={styles.secondary}>No human review or proposal is awaiting a decision.</p>}
          <ReceiptAccounting task={task} />
        </div></TabsContent>
        <TabsContent value="evidence"><Panel title="Reviewed evidence"><p>Evidence and mandatory revisions appear in the registered review and exact proposal. Current authority controls this view.</p>{task.reviews.length ? <ul className={styles.list}>{task.reviews.map(review => <li key={review.id}>{review.reviewTypeId} · {review.state} · recorded {new Date(review.createdAt).toLocaleString()}<p className={styles.identifier}>Reviewer {review.reviewerActorId}</p></li>)}</ul> : <p className={styles.secondary}>No staff review has been recorded.</p>}</Panel></TabsContent>
        <TabsContent value="result"><div className={styles.workbench}>{task.status === "reconciling" ? <Notice tone="warning" title="Original outcome requires review">The original execution cannot be confirmed. Retained receipts record earlier accounting. Native review is required before claiming a result or using a handoff.</Notice> : <>{task.completionCriteria.length ? <Panel title="Completion checklist"><ul className={styles.list}>{task.completionCriteria.map(criterion => <li key={criterion.id}><StatusBadge tone={criterion.status === "satisfied" ? "success" : criterion.status === "unresolved" ? "warning" : "neutral"}>{criterion.status.replaceAll("_", " ")}</StatusBadge><p>{criterion.reason}</p></li>)}</ul></Panel> : <Notice title="Result pending">The server has not established a terminal result.</Notice>}{task.artifacts.map(artifact => {
          const presenter = presenters.artifacts?.find(item => item.typeId === artifact.artifactTypeId && item.version === artifact.artifactVersion);
          return <Panel key={artifact.id} title="Task result">{presenter ? presenter.render(artifact, task) : <Notice title="Result presentation unavailable">This artifact type or version is unavailable.</Notice>}</Panel>;
        })}</>}<ReceiptAccounting task={task} /></div></TabsContent>
      </Tabs>
      <p role="status" aria-live="polite" className={styles.secondary}>{agentTaskStatusLabel[task.status]}{task.stopRequested ? ". Stopping new work." : ""}</p>
    </> : !frame.loading && <Notice title="No task selected">Open a saved task or delegate an exact operational exception.</Notice>}
  </section>;
}
