import type { z } from "zod";
import type {
  AgentAuthorization, AgentExecutionPermission, AgentTaskAction, AgentTaskArtifact,
  AgentTaskCreate, AgentTaskDecision, AgentTaskExecution, AgentTaskProposal, AgentTaskReview,
  AgentTaskScope, AgentTaskView, AgentTypedValue, DelegatedPrincipalReference,
} from "@airline/contracts";
import type { CredentialAuthority } from "../credential-authority.js";
import type { AgentAuthorizationProfile } from "./authorization.js";
import type { Store } from "../store.js";

export type TaskPayload = AgentTypedValue["payload"];
export interface AgentRecipeContext {
  task: AgentTaskView;
  reference: DelegatedPrincipalReference;
  authorization: AgentAuthorization;
  observation: TaskPayload;
  signal?: AbortSignal;
}
export type AgentRecipeNext =
  | { kind: "review"; reviewTypeId: string; reviewVersion: number; label: string; payload: TaskPayload; dependenciesDigest: string }
  | { kind: "input"; inputTypeId: string; inputVersion: number; label: string; payload: TaskPayload; dependenciesDigest: string }
  | { kind: "proposal"; toolId: string; toolVersion: number; input: TaskPayload; presentation: AgentTypedValue; dependenciesDigest: string; reviewId?: string }
  | { kind: "plan"; presentation: AgentTypedValue; steps: (Extract<AgentRecipeNext, { kind: "proposal" }> & { stepId: string })[] }
  | { kind: "complete"; status: "completed" | "partial"; disposition: "resolved" | "needs_human" | "no_change"; summary: string; criteria: AgentTaskView["completionCriteria"]; artifacts: Omit<AgentTaskArtifact, "id" | "taskId" | "createdAt">[] }
  | { kind: "wait"; reason: string; retryAfterSeconds?: number };
export interface AgentToolContext extends AgentRecipeContext {
  proposal: AgentTaskProposal;
  decision: AgentTaskDecision;
  review: AgentTaskReview | undefined;
  execution: AgentTaskExecution;
  /** Process-local, exact-step input. Never copied into task state or receipts. */
  secureInput?: TaskPayload;
  /** Invoked by the domain application inside the final effect transaction. */
  finalWitness(): void;
}
export interface AgentLocalTool {
  id: string;
  version: number;
  effect: string;
  permission: AgentExecutionPermission;
  secureInput?: { typeId: string; version: number; parse(value: TaskPayload): TaskPayload };
  parseInput(value: TaskPayload): TaskPayload;
  /** All waits happen here. Return only a synchronous local commit callback. */
  prepare(context: AgentToolContext): Promise<{ commit: () => AgentTypedValue }>;
  /** Match the exact original and its admitted receipt; never repeat an effect. */
  recover(action: AgentTaskAction, scope: AgentTaskScope): AgentTypedValue | undefined;
  validateReceipt(receipt: AgentTypedValue, context: { action: AgentTaskAction; scope: AgentTaskScope }): void;
}
export interface AgentRecipe {
  id: string;
  version: number;
  scopeTypeId: string;
  scopeVersion: number;
  readPermission: AgentExecutionPermission;
  dispatchMode?: "automatic" | "explicit";
  inputSchema: z.ZodType<TaskPayload>;
  controlInputSchema: z.ZodType<TaskPayload>;
  tools: readonly AgentLocalTool[];
  validateInput(input: TaskPayload, mode: AgentTaskCreate["mode"], allowedEffects: readonly string[]): void;
  /** Return bounded registered facts only; shared authorizer fences delivery. */
  inspect(context: Omit<AgentRecipeContext, "observation">): Promise<TaskPayload>;
  /** Deterministic completion/procedure; free text cannot establish success. */
  next(context: AgentRecipeContext): AgentRecipeNext;
  review?(context: AgentRecipeContext, request: AgentTaskView["reviewRequests"][number], payload: TaskPayload): TaskPayload;
  input?(context: AgentRecipeContext, request: AgentTaskView["inputRequests"][number], payload: TaskPayload): TaskPayload;
  mandateForInput?(input: TaskPayload, task: AgentTaskView): { mode: AgentTaskCreate["mode"]; allowedEffects: string[] };
  /** Compound steps resolve only exact prior original receipts; never a name lookup. */
  validateProposal?(context: AgentRecipeContext, proposal: AgentTaskProposal): void;
  /** Current read policy may retain exact originals after their effect mandate retires. */
  retainOriginalRead?(scope: AgentTaskScope): boolean;
  /** Exact action recovery may resolve retained subjects under current read authority. */
  revalidateOriginal?(context: Omit<AgentRecipeContext, "observation">, actionId: string): Promise<void>;
  /** Synchronous observed domain admission fence after all original-read awaits. */
  originalPublicationFingerprint?(task: AgentTaskView): string;
  revalidate(context: Omit<AgentRecipeContext, "observation">): Promise<void>;
}
export interface AgentRuntimeDomain {
  profile: AgentAuthorizationProfile;
  recipes: readonly AgentRecipe[];
  initialize?(store: Store): void;
  resolveScope?(credential: CredentialAuthority, input: TaskPayload): Promise<AgentTaskScope>;
}
export interface AgentExecutorAdapter {
  id: string;
  version: number;
  next(recipe: AgentRecipe, context: AgentRecipeContext): Promise<AgentRecipeNext>;
}
export const scriptedAgentExecutor: AgentExecutorAdapter = {
  id: "scripted", version: 1,
  async next(recipe, context) { return invokeAgentSync(recipe.next, context); },
};
/** Do not invoke async implementations or assimilate returned thenables. */
export function invokeAgentSync<Args extends unknown[], Result>(callback: (...args: Args) => Result, ...args: Args): Result {
  if (Object.prototype.toString.call(callback) !== "[object Function]" || "then" in callback) throw new Error("Agent policy and local commit callbacks must be synchronous.");
  const result = callback(...args);
  if (result && (typeof result === "object" || typeof result === "function") && "then" in result) {
    try { Promise.prototype.then.call(result, undefined, () => undefined); } catch { /* Never invoke an arbitrary continuation. */ }
    throw new Error("Agent policy and local commit results must finish synchronously.");
  }
  return result;
}
/** Bound a prepared/read-only wait. Never use this around an admitted effect. */
export async function awaitAgentWork<T>(work: Promise<T>, signal?: AbortSignal, timeoutMs = 30_000): Promise<T> {
  if (signal?.aborted) throw new Error("Agent attempt ended.");
  let timeout: NodeJS.Timeout | undefined;
  let abort: (() => void) | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_resolve, reject) => {
      abort = () => reject(new Error("Agent attempt ended.")); signal?.addEventListener("abort", abort, { once: true });
      timeout = setTimeout(() => reject(new Error("Agent preparation exceeded its bounded wait.")), timeoutMs); timeout.unref();
    })]);
  } finally { if (timeout) clearTimeout(timeout); if (abort) signal?.removeEventListener("abort", abort); }
}
