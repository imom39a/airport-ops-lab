import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { agentTaskViewSchema, type AgentTaskView } from "@airline/contracts";
import { CatalogEnvironment } from "../../catalog/runtime";
import { Button, FormField, Notice, Textarea } from "@airline/ui";
import { TaskWorkbench, type AgentWorkbenchPresenters, type TaskWorkbenchModel } from "./TaskWorkbench";
import type { AgentTaskFrame } from "./controller";

const taskId = "c69e0f85-3c9f-4373-a264-6ba7ab6309d2", hash = "a".repeat(64), issued = Date.now(), time = new Date(issued).toISOString(), expires = new Date(issued + 1_800_000).toISOString();
const task = agentTaskViewSchema.parse({
  contractVersion: 1, taskId, authorityTarget: { kind: "platform" }, installationId: "730155b2-1160-4b5d-a912-f89051a7029d", profileId: "test-platform-config.v1", profileVersion: 1,
  recipeId: "test.configuration.v1", recipeVersion: 1, scope: { scopeTypeId: "test.configuration.v1", scopeVersion: 1, payload: { markerId: "synthetic-marker" } }, recipeInput: {}, recipeInputRevision: 1,
  createdByActorId: "catalog-owner", ownerActorId: "catalog-owner", agentActorId: "catalog-agent", goal: "Change a synthetic configuration marker after exact human review.", mode: "resolve",
  mandate: { contractVersion: 1, id: "f7a85767-13a4-4e96-a03f-ea4ab752a5da", taskId, authorityTarget: { kind: "platform" }, scopeDigest: hash, delegatorActorId: "catalog-owner", mode: "resolve", allowedEffects: ["test.marker"], issuedAt: time, expiresAt: expires, revision: 1, taskGeneration: 1, state: "active" },
  revision: 1, generation: 1, status: "waiting_approval", stopRequested: false, requestedTerminalStatus: null, disposition: null, attentionReason: "Review this exact configuration change.",
  reviewRequests: [], reviews: [], inputRequests: [], proposals: [{ id: "4a9c6b81-90d9-4b0e-915d-5696fdf98f34", revision: 1, taskId, operationId: "f606ef83-9e82-4cdc-8095-ac25e3810170", toolId: "test.setConfigurationMarker", toolVersion: 1, input: { marker: "Reviewed" }, presentation: { typeId: "test.configuration-diff", version: 1, payload: { before: "Pending", after: "Reviewed" } }, dependenciesDigest: hash, reviewId: null, mandateId: "f7a85767-13a4-4e96-a03f-ea4ab752a5da", mandateRevision: 1, generation: 1, recipeInputRevision: 1, recipeInputDigest: hash, digest: hash, expiresAt: expires, state: "prepared" }],
  decisions: [], actions: [], artifacts: [], completionCriteria: [], allowedActions: ["approve", "reject", "pause", "cancel", "renew"], createdAt: time, updatedAt: time, viewId: hash,
});
const presenters: AgentWorkbenchPresenters = {
  scope: () => <p>Platform · synthetic configuration marker. This adapter has no passenger or Gate context.</p>,
  proposals: [{ typeId: "test.configuration-diff", version: 1, validate: payload => typeof payload.before === "string" && typeof payload.after === "string", render: proposal => <dl><dt>Current marker</dt><dd>{String(proposal.presentation.payload.before)}</dd><dt>Proposed marker</dt><dd>{String(proposal.presentation.payload.after)}</dd></dl> }],
  plans: [{ typeId: "test.configuration-plan", version: 1, validate: payload => Array.isArray(payload.labels) && payload.labels.every(label => typeof label === "string"), render: plan => <ol>{Array.isArray(plan.presentation.payload.labels) && plan.presentation.payload.labels.map((label, index) => <li key={index}>{String(label)}</li>)}</ol> }],
  artifacts: [{ typeId: "test.configuration-result", version: 1, render: () => <p>Earlier verified configuration marker</p> }],
  renewals: [{ recipeId: "test.configuration.v1", recipeVersion: 1, render: props => <><p>Same platform marker scope. Read only, 15 minutes. Current exact changes will need fresh approval.</p><Button disabled={props.disabled} onClick={() => props.submit({ mode: "investigate", durationSeconds: 900, allowedEffects: [], recipeControlInput: { markerId: "synthetic-marker" } })}>Renew exact task mandate</Button></> }],
  reviews: [{ typeId: "test.review", version: 1, render: props => <form onSubmit={event => { event.preventDefault(); props.submit({ note: props.note }); }}><FormField id="catalog-agent-review" label="Staff review note">{field => <Textarea {...field} value={props.note} onChange={event => props.editNote(event.target.value)} required minLength={3} maxLength={500} />}</FormField><Button type="submit" disabled={props.disabled || props.note.trim().length < 3}>Record staff review</Button></form> }],
};
function Preview({ variant = "approval" }: { variant?: "approval" | "review" | "empty" | "pending" | "denied" | "read-only" | "unknown" | "expired" | "plan" | "unknown-plan" | "completed" | "reconciling" }) {
  const initial: AgentTaskView = structuredClone(task);
  if (variant === "review") { initial.status = "waiting_input"; initial.proposals = []; initial.allowedActions = ["review", "cancel"]; initial.reviewRequests = [{ id: "4a9c6b81-90d9-4b0e-915d-5696fdf98f34", reviewTypeId: "test.review", reviewVersion: 1, label: "Synthetic staff review", payload: {}, dependenciesDigest: hash, generation: 1, expiresAt: expires }]; }
  if (variant === "read-only") initial.allowedActions = [];
  if (variant === "expired") initial.proposals[0]!.expiresAt = new Date(Date.now() - 1_000).toISOString();
  if (variant === "plan" || variant === "unknown-plan") {
    const planId = "3ab8d890-43ef-4b08-aea7-2c7d5654f735", original = initial.proposals[0]!;
    initial.proposals = [{ ...original, planId, planOrdinal: 1, stepId: "c91d8845-c64e-4e44-b862-1a306e11d852" }, { ...original, id: "c514c4dd-1a2d-46b2-b463-7c59c7b998b7", operationId: "c91d8845-c64e-4e44-b862-1a306e11d853", planId, planOrdinal: 2, stepId: "c91d8845-c64e-4e44-b862-1a306e11d854", presentation: { ...original.presentation, payload: { before: "Pending audit marker", after: "Reviewed audit marker" } } }];
    initial.plans = [{ id: planId, taskId, generation: 1, mandateId: initial.mandate.id, mandateRevision: 1, recipeInputRevision: 1, recipeInputDigest: hash, proposalIds: initial.proposals.map(item => item.id), presentation: { typeId: "test.configuration-plan", version: 1, payload: { labels: ["Change the synthetic configuration marker from Pending to Reviewed", "Change its synthetic audit marker from Pending to Reviewed"] } }, digest: hash, state: "prepared", expiresAt: expires }];
  }
  if (variant === "completed") { initial.status = "completed"; initial.allowedActions = []; initial.completionCriteria = [{ id: "test.marker", status: "satisfied", reason: "The synthetic marker has a matching committed receipt and current readback." }]; }
  if (variant === "reconciling") {
    const proposal = initial.proposals[0]!, actionId = "9f6da965-1543-4dd3-b437-05f1b59ef0d6", attemptId = "ccf50527-81ef-4aa0-b1bd-4d638016135e", decisionId = "a966b9d3-7d60-4bc6-becd-3db31baab612";
    initial.status = "reconciling"; initial.disposition = "needs_human"; initial.allowedActions = ["cancel"];
    initial.attentionReason = "The original execution cannot be proven. Native review is required.";
    initial.proposals = [{ ...proposal, state: "consumed" }];
    initial.decisions = [{ id: decisionId, taskId, proposalId: proposal.id, proposalRevision: proposal.revision, proposalDigest: proposal.digest, mandateId: initial.mandate.id, mandateRevision: 1, approverActorId: initial.ownerActorId, decision: "approve", createdAt: time, expiresAt: expires, state: "consumed", actionId }];
    initial.actions = [{ id: actionId, taskId, attemptId, proposalId: proposal.id, operationId: proposal.operationId, toolId: proposal.toolId, toolVersion: 1, state: "committed", intent: { typeId: proposal.toolId, version: 1, payload: proposal.input }, intentDigest: hash, receipt: { typeId: "test.configuration-receipt", version: 1, payload: { marker: "Reviewed" } }, execution: { contractVersion: 1, taskId, attemptId, actionId, agentActorId: initial.agentActorId, agentInstallationId: initial.installationId, profileId: initial.profileId, profileVersion: 1, delegatorActorId: initial.ownerActorId, mandateId: initial.mandate.id, mandateRevision: 1, taskGeneration: 1, proposalId: proposal.id, proposalRevision: 1, proposalDigest: proposal.digest, decisionId, approverActorId: initial.ownerActorId }, createdAt: time, updatedAt: time }];
    // Deliberate stale result input proves the workbench withholds it in this state.
    initial.completionCriteria = [{ id: "test.marker", status: "satisfied", reason: "Earlier configuration marker verification" }];
    initial.artifacts = [{ id: "cf8a9654-95bd-419c-bf55-de1417bd96dd", taskId, artifactTypeId: "test.configuration-result", artifactVersion: 1, payload: {}, createdAt: time }];
  }
  const [frame, setFrame] = useState<AgentTaskFrame>(() => ({ tasks: [], ...(variant !== "empty" && variant !== "denied" ? { task: initial } : {}), loading: variant === "pending", pending: variant === "pending", stale: variant === "denied", problem: variant === "denied" ? "Current task authority is unavailable." : "", goal: "", reviewNote: "", inputText: "" }));
  const local = () => setFrame(previous => ({ ...previous, problem: "Storybook action recorded locally. No task or operational request was sent." }));
  const model: TaskWorkbenchModel = { frame, refresh: local, recover: local, abandonOriginal: local, control: local, renew: local, review: local, decision: local, input: local, editReviewNote: value => setFrame(previous => ({ ...previous, reviewNote: value })), editInput: value => setFrame(previous => ({ ...previous, inputText: value })) };
  return <CatalogEnvironment consoleFrame><div className="space-y-3"><Notice title="Synthetic local preview">The shared view uses a platform configuration adapter. Controls stay inside this story.</Notice><TaskWorkbench model={model} presenters={variant === "unknown" ? {} : variant === "unknown-plan" ? { ...presenters, plans: [] } : presenters} /></div></CatalogEnvironment>;
}
const meta = {
  title: "App/Agent work/Task workbench", component: TaskWorkbench, tags: ["autodocs"],
  parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "650px" }, description: { component: "The production shared task workbench. Actor/target-bound request ownership stays in its controller. Compiled presenters supply typed reviews, exact proposals and results. This synthetic platform configuration adapter proves that the view does not require Gate, passenger or reader fields. Operational browser tests separately verify authority, receipts and recovery." } } },
} satisfies Meta<typeof TaskWorkbench>;
export default meta;
type Story = StoryObj<typeof Preview>;
export const ExactApproval: Story = { render: () => <Preview /> };
export const StaffReview: Story = { render: () => <Preview variant="review" /> };
export const Empty: Story = { render: () => <Preview variant="empty" /> };
export const Pending: Story = { render: () => <Preview variant="pending" /> };
export const Denied: Story = { render: () => <Preview variant="denied" /> };
export const ReadOnly: Story = { render: () => <Preview variant="read-only" /> };
export const UnknownPresenter: Story = { render: () => <Preview variant="unknown" /> };
export const ExpiredProposal: Story = { render: () => <Preview variant="expired" /> };
export const ExactOrderedPlan: Story = { render: () => <Preview variant="plan" /> };
export const UnknownPlan: Story = { render: () => <Preview variant="unknown-plan" /> };
export const Completed: Story = { render: () => <Preview variant="completed" /> };
export const ReconciliationRequired: Story = { render: () => <Preview variant="reconciling" /> };

// The same states with Developer mode on: lab controls, emulators and record identifiers appear in place.
export const ExactOrderedPlanDeveloperMode: Story = { ...ExactOrderedPlan, parameters: { ...ExactOrderedPlan.parameters, developerMode: "on" } };
