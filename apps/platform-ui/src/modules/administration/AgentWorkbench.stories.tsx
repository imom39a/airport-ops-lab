import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { administrationTaskSchema, type AdministrationTask } from "@airline/contracts";
import { AgentWorkbench, type AgentWorkbenchModel } from "./AgentWorkbench";
import { CatalogEnvironment } from "../../catalog/runtime";

const meta = { title: "App/Administration/Agent", component: AgentWorkbench, tags: ["autodocs"], parameters: { layout: "fullscreen", docs: { description: { component: "Actual Administration agent presentation. Named users submit goals, answer server-resolved questions, review exact actions, enter secure credentials and inspect durable receipts. Synthetic callbacks update local state. The catalog never calls a model or writes configuration." } } } } satisfies Meta<typeof AgentWorkbench>;
export default meta;
type Story = StoryObj<typeof Preview>;
const taskId = "22222222-2222-4222-a222-222222222222", stepId = "33333333-3333-4333-a333-333333333333";
const catalogAgentTask = administrationTaskSchema.parse({ contractVersion: 1, id: taskId, ownerActorId: "catalog-human", agentActorId: "catalog-agent", installationId: "catalog-installation", authorityTarget: { kind: "platform" }, goal: "Create Avery with username avery.agent and email avery@example.invalid.", revision: 3, status: "awaiting-approval", steps: [{ id: stepId, label: "Create Avery (avery.agent; avery@example.invalid)", needsSecret: true, operation: { tool: "admin.account.create", account: { name: "Avery", username: "avery.agent", email: "avery@example.invalid" } } }], planDigest: "a".repeat(64), question: null, receipts: [], discovery: [], problem: null, createdAt: "2026-10-10T15:00:00.000Z", updatedAt: "2026-10-10T15:00:00.000Z" });
type State = "empty" | "question" | "review" | "secret" | "running" | "completed" | "denied" | "unavailable" | "uncertain" | "long";
function Preview({ state = "empty" }: { state?: State }) {
  const [goal, setGoal] = useState(""), [answer, setAnswer] = useState("");
  const initial = state === "empty" || state === "unavailable" ? undefined : { ...catalogAgentTask,
    ...(state === "question" ? { status: "needs-input" as const, steps: [], planDigest: null, question: { id: "44444444-4444-4444-a444-444444444444", prompt: "Which Example Air tenant should this task use?", choices: [{ value: "catalog-tenant-one", label: "Example Air · first synthetic tenant" }, { value: "catalog-tenant-two", label: "Example Air · second synthetic tenant" }] } } : {}),
    ...(state === "secret" ? { status: "needs-secret" as const } : {}),
    ...(state === "running" ? { status: "running" as const } : {}),
    ...(state === "completed" ? { status: "completed" as const, receipts: [{ stepId, tool: "admin.account.create" as const, agentActorId: "catalog-agent", delegatorActorId: "catalog-human", approverActorId: "catalog-human", mandateId: "catalog-mandate", authorizationId: "catalog-authorization", intentDigest: "b".repeat(64), resourceId: "catalog-avery", summary: "Created Avery (avery.agent)", committedAt: "2026-10-10T15:01:00.000Z" }] } : {}),
    ...(state === "denied" ? { status: "blocked" as const, problem: "The original delegated authority changed. Start a new task. No action was executed." } : {}),
    ...(state === "long" ? { goal: "Create a synthetic employee with a long name, add them to a customer tenant with a long display name, and grant bounded airport-agent access to the selected Departure practice workspace after reviewing the exact identifiers and values." } : {}),
  };
  const [task, setTask] = useState<AdministrationTask | undefined>(initial);
  const model: AgentWorkbenchModel = { goal, answer, task, tasks: task ? [task] : [], targetKey: '{"kind":"platform"}', targets: [{ value: '{"kind":"platform"}', label: "Platform account and configuration authority" }], installationId: state === "denied" ? undefined : "catalog-installation", modelConfigured: state !== "unavailable", loading: false, pending: state === "running", problem: state === "unavailable" ? "The OpenRouter connection is not configured." : "", uncertain: state === "uncertain", editGoal: setGoal, editAnswer: setAnswer, selectTarget: () => {},
    requestPlan: async () => { setTask({ ...catalogAgentTask, goal: goal || catalogAgentTask.goal }); setGoal(""); },
    answerQuestion: async () => { setTask(catalogAgentTask); setAnswer(""); }, approve: async () => { if (task) setTask({ ...task, status: "needs-secret" }); },
    execute: async () => { if (task) setTask({ ...task, status: "completed", receipts: [{ stepId, tool: "admin.account.create", agentActorId: "catalog-agent", delegatorActorId: "catalog-human", approverActorId: "catalog-human", mandateId: "catalog-mandate", authorizationId: "catalog-authorization", intentDigest: "b".repeat(64), resourceId: "catalog-avery", summary: "Created Avery (avery.agent)", committedAt: "2026-10-10T15:01:00.000Z" }] }); },
    stop: async () => { if (task) setTask({ ...task, status: "stopped" }); }, refresh: async () => {}, recover: async () => {}, inspect: async () => {},
  };
  return <AgentWorkbench model={model} />;
}
export const Empty: Story = { render: () => <CatalogEnvironment consoleFrame><Preview /></CatalogEnvironment> };
export const Ambiguity: Story = { render: () => <CatalogEnvironment consoleFrame><Preview state="question" /></CatalogEnvironment> };
export const PlanReview: Story = { render: () => <CatalogEnvironment consoleFrame><Preview state="review" /></CatalogEnvironment> };
export const SecureInput: Story = { render: () => <CatalogEnvironment consoleFrame><Preview state="secret" /></CatalogEnvironment> };
export const Running: Story = { render: () => <CatalogEnvironment consoleFrame><Preview state="running" /></CatalogEnvironment> };
export const Receipts: Story = { render: () => <CatalogEnvironment consoleFrame><Preview state="completed" /></CatalogEnvironment> };
export const Denied: Story = { render: () => <CatalogEnvironment consoleFrame><Preview state="denied" /></CatalogEnvironment> };
export const ModelUnavailable: Story = { render: () => <CatalogEnvironment consoleFrame><Preview state="unavailable" /></CatalogEnvironment> };
export const UncertainReply: Story = { render: () => <CatalogEnvironment consoleFrame><Preview state="uncertain" /></CatalogEnvironment> };
export const LongContent: Story = { render: () => <CatalogEnvironment consoleFrame><Preview state="long" /></CatalogEnvironment> };
