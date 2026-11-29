import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AgentTaskArtifact, AgentTaskControl, AgentTaskProposal, AgentTaskView, AgentTypedValue } from "@airline/contracts";
import { Button, Disclosure, FormField, Notice, Panel, Spinner, StatusBadge, Table, Tabs, TabsContent, TabsList, TabsTrigger, Textarea, DeveloperOnly, useDeveloperMode } from "@airline/ui";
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
/** The status an agent reads. Developer mode keeps the runtime's own terms. */
export const agentStatusLabel = (status: AgentTaskView["status"], developer: boolean) => !developer && status === "completed" ? "Task complete" : agentTaskStatusLabel[status];
/** A proposal or plan state in plain words. "prepared" means it waits for the agent. */
const proposalStateLabel = (state: string, developer: boolean) => developer ? state : ({ prepared: "Waiting for your approval", approved: "Approved", rejected: "Rejected", consumed: "Done", invalidated: "Changed. Look again", expired: "Expired" } as Record<string, string>)[state] ?? state.replaceAll("_", " ");
/** "until 10:55" today, with the date when the mandate ends on another day. */
function untilLabel(instant: string) { const end = new Date(instant), time = end.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }); return end.toDateString() === new Date().toDateString() ? time : `${time} on ${end.toLocaleDateString()}`; }
const targetLabel = (task: AgentTaskView) => task.authorityTarget.kind === "platform" ? "Platform" : task.authorityTarget.kind === "tenant" ? `Tenant ${task.authorityTarget.tenantId}` : `Workspace ${task.authorityTarget.workspaceId}`;
/** "gate.resolve-hold" reads as "Resolve hold". The tool identifier stays in Developer mode. */
function plainTool(toolId: string) { const text = (toolId.split(/[.:/]/).at(-1) ?? toolId).replace(/[-_]/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase(); return text.charAt(0).toUpperCase() + text.slice(1); }
function ReceiptAccounting({ task }: { task: AgentTaskView }) {
  const developer = useDeveloperMode();
  return task.actions.length ? <Panel title={developer ? "Action outcomes" : "What the AI did"} description={developer ? "Approval and progress do not establish an effect. These states come from the retained action records." : "An approved step counts only once it shows as done here."}><Table caption="Agent action accounting"><thead><tr><th scope="col">Action</th><th scope="col">Outcome</th><th scope="col">Attribution</th></tr></thead><tbody>{task.actions.map(action => <tr key={action.id}><td>{developer ? action.toolId : plainTool(action.toolId)}{developer && <Disclosure summary="Original identities"><p className={styles.identifier}>Action {action.id}</p><p className={styles.identifier}>Operation {action.operationId}</p></Disclosure>}</td><td>{action.state === "committed" ? (developer ? "Committed receipt retained" : "Done") : action.state === "effect_unknown" ? (developer ? "Outcome unknown" : "Not confirmed") : action.state.replaceAll("_", " ")}</td><td><span>AI agent</span>{developer && <Disclosure summary="Delegation and approval"><p className={styles.identifier}>Agent {action.execution.agentActorId}</p><p className={styles.identifier}>Delegated by {action.execution.delegatorActorId}</p><p className={styles.identifier}>Approved by {action.execution.approverActorId}</p></Disclosure>}</td></tr>)}</tbody></Table></Panel> : null;
}
export function TaskWorkbench({ model, presenters = {}, compact = false }: { model: TaskWorkbenchModel; presenters?: AgentWorkbenchPresenters; compact?: boolean }) {
  const { frame } = model, task = frame.task, heading = useRef<HTMLElement>(null), developer = useDeveloperMode();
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
    {frame.problem && <Notice tone={frame.stale ? "warning" : "neutral"} title={frame.original ? (developer ? "Original request needs confirmation" : "Your last request did not confirm") : "AI work update"}>{frame.problem}</Notice>}
    {frame.original && <Notice tone="warning" title={developer ? "Recover the original request" : "Check your last request"}>{developer ? "This saved request must be resolved before another action. No task details or review notes are stored in the browser." : "Check it again before your next action."}<div className={styles.actions}><Button variant="secondary" disabled={frame.pending} onClick={model.recover}>{developer ? "Check original request" : "Check again"}</Button><Button variant="secondary" disabled={frame.pending} onClick={model.abandonOriginal}>{developer ? "Abandon if not admitted" : "Discard it if it was not received"}</Button></div></Notice>}
    {task ? <>
      <Panel title={developer ? `AI task · ${task.profileId}` : "AI task"} ref={heading} tabIndex={-1} actions={<div className={styles.actions}><Button variant="secondary" disabled={frame.pending || frame.loading} onClick={model.refresh}>Refresh task</Button>{task.allowedActions.includes("pause") && <Button variant="secondary" disabled={frame.pending || !!frame.original} onClick={() => model.control("pause")}>Pause task</Button>}{task.allowedActions.includes("cancel") && <Button variant="danger" disabled={frame.pending || !!frame.original} onClick={() => model.control("cancel")}>Stop task</Button>}</div>}>
        <div className={styles.status}><StatusBadge tone={task.status === "completed" ? "success" : task.status === "failed" ? "danger" : "neutral"}>{agentStatusLabel(task.status, developer)}</StatusBadge>{task.stopRequested && <StatusBadge tone="warning">Stopping new work</StatusBadge>}<span>{task.mode === "resolve" ? (developer ? "Reviewed resolution" : "Fix it, with my approval") : (developer ? "Investigation" : "Investigate only")}</span></div>
        {!developer && <h3 className={styles.partHeading}>What was asked</h3>}
        <p>{task.goal}</p>
        {presenters.scope?.(task) ?? <DeveloperOnly><p>{targetLabel(task)}</p></DeveloperOnly>}
        <p className={styles.secondary}>{developer ? `Mandate ends ${new Date(task.mandate.expiresAt).toLocaleString()}.` : `The AI can work on this until ${untilLabel(task.mandate.expiresAt)}.`}</p>
        {task.attentionReason && <Notice title="Next step">{task.attentionReason}</Notice>}
        {task.allowedActions.includes("resume") && <Button disabled={disabled} onClick={() => model.control("resume")}>{developer ? "Resume with current mandate" : "Resume task"}</Button>}
        {developer && <Disclosure summary="Task and authority identities"><dl className={styles.facts}><div><dt>Task</dt><dd>{task.taskId}</dd></div><div><dt>Human owner</dt><dd>{task.ownerActorId}</dd></div><div><dt>Agent delegate</dt><dd>{task.agentActorId}</dd></div><div><dt>Target</dt><dd>{targetLabel(task)}</dd></div><div><dt>Task revision</dt><dd>{task.revision} · generation {task.generation}</dd></div></dl></Disclosure>}
        {task.allowedActions.includes("renew") && <Disclosure summary={developer ? "Renew task mandate" : "Extend this delegation"}>{presenters.renewals?.find(item => item.recipeId === task.recipeId && item.recipeVersion === task.recipeVersion)?.render({ task, permissions: frame.catalog?.permissions ?? [], disabled: frame.pending || frame.stale || !!frame.original, submit: model.renew }) ?? <Notice title="Mandate form unavailable">This recipe has no installed renewal form. Its authority cannot be expanded from a text reply.</Notice>}</Disclosure>}
      </Panel>
      <Tabs defaultValue="activity"><TabsList aria-label="AI task sections"><TabsTrigger value="activity">Activity</TabsTrigger><TabsTrigger value="evidence">Evidence</TabsTrigger><TabsTrigger value="result">Result</TabsTrigger></TabsList>
        <TabsContent value="activity"><div className={styles.workbench}>
          {(task.status === "queued" || task.status === "running" || task.status === "reconciling") && <Spinner label={agentStatusLabel(task.status, developer)} />}
          {/* The agent reads a task in one order: what the AI proposes, what it needs, what it did. Developer mode keeps the runtime order. */}
          {!developer && (task.plans.length > 0 || task.proposals.length > 0) && <h3 className={styles.partHeading}>What the AI proposes</h3>}
          {!developer && <>
          {task.plans.map(plan => {
            const presenter = presenters.plans?.find(item => item.typeId === plan.presentation.typeId && item.version === plan.presentation.version);
            const steps = plan.proposalIds.map(id => task.proposals.find(proposal => proposal.id === id));
            const first = steps[0], exact = plan.generation === task.generation && plan.mandateId === task.mandate.id && plan.mandateRevision === task.mandate.revision && plan.recipeInputRevision === task.recipeInputRevision && new Set(plan.proposalIds).size === plan.proposalIds.length && steps.every((step, index) => step && step.taskId === task.taskId && step.planId === plan.id && step.planOrdinal === index + 1 && step.generation === plan.generation && step.mandateId === plan.mandateId && step.mandateRevision === plan.mandateRevision && step.state === "prepared" && Date.parse(step.expiresAt) > now);
            const actionable = exact && plan.state === "prepared" && !!presenter?.validate(plan.presentation.payload) && Date.parse(plan.expiresAt) > now && !disabled;
            return <Panel key={plan.id} title={developer ? "Exact ordered plan" : "Proposed plan"}><p>{developer ? "Approve all listed steps together. Individual steps cannot be approved separately." : "You approve or reject all steps together."}</p>{presenter ? presenter.render(plan, task) : <Notice title="Plan presentation unavailable">This compound plan has no installed presentation. No step can be approved here.</Notice>}<StatusBadge>{plan.state === "approved" ? "Approved; outcomes pending" : proposalStateLabel(plan.state, developer)}</StatusBadge><div className={styles.actions}>{task.allowedActions.includes("approve") && <Button disabled={!actionable} onClick={() => { if (first) model.decision(first, "approve"); }}>{developer ? "Approve exact plan" : "Approve plan"}</Button>}{task.allowedActions.includes("reject") && <Button variant="secondary" disabled={!actionable} onClick={() => { if (first) model.decision(first, "reject"); }}>{developer ? "Reject proposed plan" : "Reject plan"}</Button>}</div></Panel>;
          })}
          {task.proposals.map(proposal => {
            const presenter = presenters.proposals?.find(item => item.typeId === proposal.presentation.typeId && item.version === proposal.presentation.version);
            const expired = Date.parse(proposal.expiresAt) <= now;
            const actionable = !proposal.planId && proposal.state === "prepared" && !!presenter && (!presenter.validate || presenter.validate(proposal.presentation.payload)) && !expired && !disabled;
            return <Panel key={proposal.id} title={proposal.planId ? `${developer ? "Ordered plan step" : "Step"} ${proposal.planOrdinal ?? ""}` : developer ? "Exact proposed change" : "Proposed change"}><StatusBadge>{proposal.state === "prepared" && expired ? "Expired; refresh proposal" : proposal.state === "approved" ? "Approved; outcome pending" : proposal.state === "consumed" ? (developer ? "Original action accounted for" : "Done") : proposal.state === "invalidated" ? "Proposal changed" : proposalStateLabel(proposal.state, developer)}</StatusBadge>{presenter ? presenter.render(proposal, task) : <Notice title="Proposal presentation unavailable">This proposal version has no installed renderer. Refresh or use the native workflow.</Notice>}<p className={styles.secondary}>Proposal expires {new Date(proposal.expiresAt).toLocaleString()}.</p>{proposal.planId ? <p className={styles.secondary}>{developer ? "This step belongs to the exact ordered plan above." : "Part of the plan above."}</p> : <div className={styles.actions}>{task.allowedActions.includes("approve") && <Button disabled={!actionable} onClick={() => model.decision(proposal, "approve")}>{developer ? "Approve exact change" : "Approve change"}</Button>}{task.allowedActions.includes("reject") && <Button variant="secondary" disabled={!actionable} onClick={() => model.decision(proposal, "reject")}>{developer ? "Reject proposed change" : "Reject change"}</Button>}</div>}</Panel>;
          })}
          </>}
          {!developer && (task.reviewRequests.length > 0 || task.inputRequests.length > 0) && <h3 className={styles.partHeading}>What it needs from you</h3>}
          {task.reviewRequests.map(request => {
            const presenter = presenters.reviews?.find(item => item.typeId === request.reviewTypeId && item.version === request.reviewVersion);
            return <Panel key={request.id} title={request.label} description={developer ? "Staff review records your judgment. Exact change approval follows separately." : "Record your review. You approve any change separately."}>{presenter ? presenter.render({ task, request, note: frame.reviewNote, editNote: model.editReviewNote, disabled: disabled || Date.parse(request.expiresAt) <= now || !task.allowedActions.includes("review"), submit: payload => model.review(request, payload) }) : <Notice title="Review form unavailable">This review type or version has no installed presentation. No review can be submitted here.</Notice>}</Panel>;
          })}
          {task.inputRequests.map(request => {
            const presenter = presenters.inputs?.find(item => item.typeId === request.inputTypeId && item.version === request.inputVersion);
            return <Panel key={request.id} title={request.label}>{presenter ? presenter.render({ task, request, disabled: disabled || !task.allowedActions.includes("input"), submit: payload => model.input(request, payload) }) : request.inputTypeId === "agent.clarification" && request.inputVersion === 1 ? <form className={styles.form} onSubmit={event => { event.preventDefault(); model.input(request, { text: frame.inputText }); }}><FormField id={`agent-input-${request.id}`} label="Your response">{props => <Textarea {...props} value={frame.inputText} onChange={event => model.editInput(event.target.value)} required maxLength={4_000} rows={3} />}</FormField><Button type="submit" disabled={disabled || !task.allowedActions.includes("input") || !frame.inputText.trim()}>Send response</Button></form> : <Notice title="Input form unavailable">This input type or version is unavailable. A text reply cannot satisfy it.</Notice>}</Panel>;
          })}
          {developer && <>
          {task.plans.map(plan => {
            const presenter = presenters.plans?.find(item => item.typeId === plan.presentation.typeId && item.version === plan.presentation.version);
            const steps = plan.proposalIds.map(id => task.proposals.find(proposal => proposal.id === id));
            const first = steps[0], exact = plan.generation === task.generation && plan.mandateId === task.mandate.id && plan.mandateRevision === task.mandate.revision && plan.recipeInputRevision === task.recipeInputRevision && new Set(plan.proposalIds).size === plan.proposalIds.length && steps.every((step, index) => step && step.taskId === task.taskId && step.planId === plan.id && step.planOrdinal === index + 1 && step.generation === plan.generation && step.mandateId === plan.mandateId && step.mandateRevision === plan.mandateRevision && step.state === "prepared" && Date.parse(step.expiresAt) > now);
            const actionable = exact && plan.state === "prepared" && !!presenter?.validate(plan.presentation.payload) && Date.parse(plan.expiresAt) > now && !disabled;
            return <Panel key={plan.id} title={developer ? "Exact ordered plan" : "Proposed plan"}><p>{developer ? "Approve all listed steps together. Individual steps cannot be approved separately." : "You approve or reject all steps together."}</p>{presenter ? presenter.render(plan, task) : <Notice title="Plan presentation unavailable">This compound plan has no installed presentation. No step can be approved here.</Notice>}<StatusBadge>{plan.state === "approved" ? "Approved; outcomes pending" : proposalStateLabel(plan.state, developer)}</StatusBadge><div className={styles.actions}>{task.allowedActions.includes("approve") && <Button disabled={!actionable} onClick={() => { if (first) model.decision(first, "approve"); }}>{developer ? "Approve exact plan" : "Approve plan"}</Button>}{task.allowedActions.includes("reject") && <Button variant="secondary" disabled={!actionable} onClick={() => { if (first) model.decision(first, "reject"); }}>{developer ? "Reject proposed plan" : "Reject plan"}</Button>}</div></Panel>;
          })}
          {task.proposals.map(proposal => {
            const presenter = presenters.proposals?.find(item => item.typeId === proposal.presentation.typeId && item.version === proposal.presentation.version);
            const expired = Date.parse(proposal.expiresAt) <= now;
            const actionable = !proposal.planId && proposal.state === "prepared" && !!presenter && (!presenter.validate || presenter.validate(proposal.presentation.payload)) && !expired && !disabled;
            return <Panel key={proposal.id} title={proposal.planId ? `${developer ? "Ordered plan step" : "Step"} ${proposal.planOrdinal ?? ""}` : developer ? "Exact proposed change" : "Proposed change"}><StatusBadge>{proposal.state === "prepared" && expired ? "Expired; refresh proposal" : proposal.state === "approved" ? "Approved; outcome pending" : proposal.state === "consumed" ? (developer ? "Original action accounted for" : "Done") : proposal.state === "invalidated" ? "Proposal changed" : proposalStateLabel(proposal.state, developer)}</StatusBadge>{presenter ? presenter.render(proposal, task) : <Notice title="Proposal presentation unavailable">This proposal version has no installed renderer. Refresh or use the native workflow.</Notice>}<p className={styles.secondary}>Proposal expires {new Date(proposal.expiresAt).toLocaleString()}.</p>{proposal.planId ? <p className={styles.secondary}>{developer ? "This step belongs to the exact ordered plan above." : "Part of the plan above."}</p> : <div className={styles.actions}>{task.allowedActions.includes("approve") && <Button disabled={!actionable} onClick={() => model.decision(proposal, "approve")}>{developer ? "Approve exact change" : "Approve change"}</Button>}{task.allowedActions.includes("reject") && <Button variant="secondary" disabled={!actionable} onClick={() => model.decision(proposal, "reject")}>{developer ? "Reject proposed change" : "Reject change"}</Button>}</div>}</Panel>;
          })}
          </>}
          {!task.reviewRequests.length && !task.inputRequests.length && !task.proposals.length && <p className={styles.secondary}>{developer ? "No human review or proposal is awaiting a decision." : "Nothing is waiting for your decision."}</p>}
          <ReceiptAccounting task={task} />
        </div></TabsContent>
        <TabsContent value="evidence"><Panel title="Reviewed evidence"><p>{developer ? "Evidence and mandatory revisions appear in the registered review and exact proposal. Current authority controls this view." : "The reviews recorded on this task."}</p>{task.reviews.length ? <ul className={styles.list}>{task.reviews.map(review => <li key={review.id}>{developer ? `${review.reviewTypeId} · ` : "Staff review · "}{review.state} · recorded {new Date(review.createdAt).toLocaleString()}{developer && <p className={styles.identifier}>Reviewer {review.reviewerActorId}</p>}</li>)}</ul> : <p className={styles.secondary}>No staff review has been recorded.</p>}</Panel></TabsContent>
        <TabsContent value="result"><div className={styles.workbench}>{task.status === "reconciling" ? <Notice tone="warning" title={developer ? "Original outcome requires review" : "The result could not be confirmed"}>{developer ? "The original execution cannot be confirmed. Retained receipts record earlier accounting. Native review is required before claiming a result or using a handoff." : "Check the passenger in Lobby or at the Gate before relying on this task."}</Notice> : <>{task.completionCriteria.length ? <Panel title="Completion checklist"><ul className={styles.list}>{task.completionCriteria.map(criterion => <li key={criterion.id}><StatusBadge tone={criterion.status === "satisfied" ? "success" : criterion.status === "unresolved" ? "warning" : "neutral"}>{criterion.status.replaceAll("_", " ")}</StatusBadge><p>{criterion.reason}</p></li>)}</ul></Panel> : <Notice title="Result pending">{developer ? "The server has not established a terminal result." : "The task has not finished yet."}</Notice>}{task.artifacts.map(artifact => {
          const presenter = presenters.artifacts?.find(item => item.typeId === artifact.artifactTypeId && item.version === artifact.artifactVersion);
          return <Panel key={artifact.id} title="Task result">{presenter ? presenter.render(artifact, task) : <Notice title="Result presentation unavailable">This artifact type or version is unavailable.</Notice>}</Panel>;
        })}</>}<ReceiptAccounting task={task} /></div></TabsContent>
      </Tabs>
      <p role="status" aria-live="polite" className={styles.secondary}>{agentStatusLabel(task.status, developer)}{task.stopRequested ? ". Stopping new work." : ""}</p>
    </> : !frame.loading && <Notice title="No task selected">{developer ? "Open a saved task or delegate an exact operational exception." : "Open a task, or delegate an exception from the Gate."}</Notice>}
  </section>;
}
