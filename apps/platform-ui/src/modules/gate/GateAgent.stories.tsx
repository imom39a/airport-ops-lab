import { useMemo } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { agentTaskControlSchema, agentTaskViewSchema, type AgentTaskScope, type AgentTaskView } from "@airline/contracts";
import { Notice } from "@airline/ui";
import type { AgentTaskApi } from "../agent-work";
import { CatalogEnvironment, catalogWorkspace } from "../../catalog/runtime";
import { catalogFlight, catalogState } from "../../catalog/fixtures";
import { GateAgentEntry } from "./GateAgentEntry";

const taskId = "c69e0f85-3c9f-4373-a264-6ba7ab6309d2", installationId = "730155b2-1160-4b5d-a912-f89051a7029d", hash = "a".repeat(64);
const target = { kind: "workspace" as const, tenantId: catalogWorkspace.tenantId, workspaceId: catalogWorkspace.id }, leg = { ...catalogState.passengerLegs[0]!, hold: { code: "SYNTHETIC_REVIEW", kind: "synthetic" as const, reason: "Synthetic staff review required" } };
const scope: AgentTaskScope = { scopeTypeId: "gate.single-exception", scopeVersion: 1, payload: { tenantId: target.tenantId, workspaceId: target.workspaceId, installation: { id: "catalog-synthetic-installation", environment: "synthetic", namespace: "synthetic:catalog-run" }, synthetic: { runId: catalogState.runId, resetGeneration: 0 }, sourceGeneration: 1, flightLegId: catalogFlight.id, passengerLegId: leg.id, originDate: catalogFlight.originDate, flightLeg: { tenantId: target.tenantId, namespace: "synthetic:catalog-run", kind: "flightLeg", id: "canonical-catalog-flight" }, passengerLeg: { tenantId: target.tenantId, namespace: "synthetic:catalog-run", kind: "passengerLeg", id: "canonical-catalog-passenger" } } };
const issued = Date.now(), time = new Date(issued).toISOString(), expires = new Date(issued + 1_800_000).toISOString(), reviewId = "4a9c6b81-90d9-4b0e-915d-5696fdf98f34";
function reviewTask(): AgentTaskView {
  return agentTaskViewSchema.parse({ contractVersion: 1, taskId, authorityTarget: target, installationId, profileId: "gate-operations.v1", profileVersion: 1, recipeId: "gate.single-exception.v1", recipeVersion: 1, scope, recipeInput: { requestedRemedies: ["resolveSyntheticHold"] }, recipeInputRevision: 1, createdByActorId: "catalog-actor", ownerActorId: "catalog-actor", agentActorId: "catalog-gate-ai", goal: "Resolve Lina Patel’s reviewed synthetic exception.", mode: "resolve", mandate: { contractVersion: 1, id: "f7a85767-13a4-4e96-a03f-ea4ab752a5da", taskId, authorityTarget: target, scopeDigest: hash, delegatorActorId: "catalog-actor", mode: "resolve", allowedEffects: ["gate.resolveSyntheticHold"], issuedAt: time, expiresAt: expires, revision: 1, taskGeneration: 1, state: "active" }, revision: 1, generation: 1, status: "waiting_input", stopRequested: false, requestedTerminalStatus: null, disposition: null, attentionReason: "Review the exact synthetic hold before proposing a change.", reviewRequests: [{ id: reviewId, reviewTypeId: "gate.synthetic-hold-review", reviewVersion: 1, label: "Review the synthetic hold", payload: { passengerLegRevision: leg.revision, holdFingerprint: hash, procedureId: "gate.synthetic-review.v1", procedureVersion: 1, evidenceReferenceIds: ["catalog-evidence"], hold: leg.hold, displayName: "Lina Patel", displayFlight: catalogFlight.displayFlight }, dependenciesDigest: hash, generation: 1, expiresAt: expires }], reviews: [], inputRequests: [], proposals: [], decisions: [], actions: [], artifacts: [], completionCriteria: [], allowedActions: ["review", "pause", "cancel", "renew"], createdAt: time, updatedAt: time, viewId: hash });
}
function localClient(denied: boolean) {
  let current = reviewTask();
  const api: AgentTaskApi = {
    catalog: async () => ({ contractVersion: 1, authorityTarget: target, profiles: [], installations: denied ? [] : [{ contractVersion: 1, id: installationId, authorityTarget: target, profileId: "gate-operations.v1", profileVersion: 1, agentActorId: "catalog-gate-ai", enabled: true, revision: 1 }], permissions: denied ? [] : ["ai.tasks.create", "ai.tasks.delegate", "ai.tasks.read", "ai.tasks.review", "ai.tasks.approve", "ai.core.gate.read", "ai.core.gate.resolveSyntheticHold"] }),
    list: async () => [], task: async () => structuredClone(current), create: async () => structuredClone(current),
    mutate: async (_context, _taskId, action, input) => {
      if (action === "reviews") {
        current = { ...current, revision: 2, status: "waiting_approval", reviewRequests: [], allowedActions: ["approve", "reject", "pause", "cancel", "renew"], proposals: [{ id: "021a82ac-ff35-4d18-a597-f439f96e8b60", revision: 1, taskId, operationId: "f606ef83-9e82-4cdc-8095-ac25e3810170", toolId: "gate.resolveSyntheticHold", toolVersion: 1, input: {}, presentation: { typeId: "gate.hold-proposal", version: 1, payload: { displayName: "Lina Patel", displayFlight: catalogFlight.displayFlight, before: leg.hold, after: null, passengerLegRevision: leg.revision, reviewId, note: "Local synthetic review recorded in Storybook.", accepted: false, boarded: false } }, dependenciesDigest: hash, reviewId, mandateId: current.mandate.id, mandateRevision: 1, generation: 1, recipeInputRevision: 1, recipeInputDigest: hash, digest: hash, expiresAt: expires, state: "prepared" }] };
      } else if (action === "decisions") {
        current = { ...current, revision: 3, status: "completed", disposition: "resolved", attentionReason: null, proposals: [], allowedActions: [], completionCriteria: [{ id: "gate.hold-disposition", status: "satisfied", reason: "Synthetic local preview of a verified hold outcome. No operational effect occurred." }], artifacts: [{ id: "31c1571d-6bdd-4726-b04f-3465423d88c8", taskId, artifactTypeId: "gate.native-handoff", artifactVersion: 1, payload: { workspaceId: target.workspaceId, runId: catalogState.runId, flightLegId: catalogFlight.id, passengerLegId: leg.id, reservationId: "catalog-reservation", destination: "passenger-desk", nextStep: "check-in", requiresNativeStaff: true }, createdAt: time }] };
      } else if (action === "control") {
        const control = agentTaskControlSchema.parse(input);
        if (control.action === "cancel") current = { ...current, status: "canceled", stopRequested: true, allowedActions: [] };
        else if (control.action === "pause") current = { ...current, revision: current.revision + 1, generation: current.generation + 1, status: "suspended", stopRequested: true, goal: "Task authority requires renewal", recipeInput: {}, mandate: { ...current.mandate, state: "revoked", taskGeneration: current.generation + 1 }, reviewRequests: [], reviews: [], proposals: [], actions: [], artifacts: [], allowedActions: ["renew", "cancel"] };
        else {
          const mode = control.action === "renew" ? control.mode : current.mode, generation = current.generation + 1, fresh = reviewTask();
          const renewed = Date.now(), issuedAt = new Date(renewed).toISOString(), expiresAt = new Date(renewed + (control.action === "renew" ? control.durationSeconds : 900) * 1_000).toISOString();
          current = { ...fresh, revision: current.revision + 1, generation, recipeInputRevision: current.recipeInputRevision + 1, recipeInput: control.action === "renew" ? control.recipeControlInput : current.recipeInput, mode, status: mode === "investigate" ? "completed" : "waiting_input", reviewRequests: mode === "investigate" ? [] : fresh.reviewRequests.map(request => ({ ...request, generation, expiresAt })), allowedActions: mode === "investigate" ? [] : fresh.allowedActions, mandate: { ...current.mandate, id: crypto.randomUUID(), revision: current.mandate.revision + 1, state: "active", taskGeneration: generation, mode, allowedEffects: control.action === "renew" ? control.allowedEffects : current.mandate.allowedEffects, issuedAt, expiresAt } };
        }
      }
      return structuredClone(current);
    },
    lookup: async (_context, index) => ({ contractVersion: 1, requestId: index.requestId, requestDigest: index.requestDigest, state: "admitted", taskId, outcomeId: null, resultingRevision: current.revision, absenceProvesNoEffect: false }),
    fence: async (_context, index) => ({ contractVersion: 1, requestId: index.requestId, requestDigest: index.requestDigest, state: "fenced", taskId: null, outcomeId: null, resultingRevision: null, absenceProvesNoEffect: true }),
  };
  return { api, resolveScope: async () => structuredClone(scope) };
}
function Preview({ inline = true, denied = false }: { inline?: boolean; denied?: boolean }) {
  const client = useMemo(() => localClient(denied), [denied]);
  return <CatalogEnvironment><div className="max-w-3xl space-y-4 p-4"><Notice title="Synthetic local Gate AI preview">Open Delegate exception, record staff review, approve the separate exact proposal and inspect Result. All reads and changes use local callbacks. Native handoff navigation stays in this preview.</Notice><GateAgentEntry runId={catalogState.runId} flight={catalogFlight} leg={leg} displayName="Lina Patel" inline={inline} client={client} /></div></CatalogEnvironment>;
}
const meta = { title: "App/Gate/Agent work", component: GateAgentEntry, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "750px" }, description: { component: "The actual contextual Gate launch and shared task workbench with compiled Gate review, proposal and native result presenters. This fixture injects the same public task API contract with local responses and suppresses live delivery. Opening AI has no reader effect. Public browser tests verify operational authority and effects." } } } } satisfies Meta<typeof GateAgentEntry>;
export default meta;
type Story = StoryObj<typeof Preview>;
export const InlineWorkflow: Story = { render: () => <Preview /> };
export const DialogWorkflow: Story = { render: () => <Preview inline={false} /> };
export const AIUnavailable: Story = { render: () => <Preview denied /> };
