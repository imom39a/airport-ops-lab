import { RequestError, StaleContextError, type ContextLease } from "@airline/operational-client";

export interface AgentRequest<T> {
    method: "GET" | "POST";
    path: `/${string}`;
    context: ContextLease;
    signal?: AbortSignal;
    body?: unknown;
    requestId?: string;
    onOriginalPublication?(value: string | null): void;
    decode(value: unknown): T;
}
export interface AgentTransport {
  request<T>(input: AgentRequest<T>): Promise<T>;
}

/** Uses the existing named session and its captured CSRF credential. */
export function createAgentTransport(options: { fetch?: typeof fetch; origin?: string } = {}): AgentTransport {
  const send = options.fetch ?? fetch;
  return {
    async request<T>(input: AgentRequest<T>): Promise<T> {
      const { context } = input;
      if (context.context.realm !== "named") throw new RequestError("AI work requires a named employee session.", 403, {});
      if (!/^\/(?:agents|agent-tasks|agent-requests)(?:[/?]|$)/.test(input.path) || /[\\#]/.test(input.path)) throw Error("Use a compiled agent application path.");
      const signal = input.signal ? AbortSignal.any([context.signal, input.signal]) : context.signal;
      const current = () => { if (!context.isCurrent()) throw new StaleContextError(); signal.throwIfAborted(); };
      current();
      const path = `/api/v1/app${input.path}`, url = options.origin ? new URL(path, options.origin).href : path;
      const body = input.method === "POST" ? JSON.stringify(input.body) : undefined;
      const requestId = input.requestId ?? (input.body && typeof input.body === "object" && "requestId" in input.body ? String(input.body.requestId) : undefined);
      const response = await send(url, {
        method: input.method, credentials: "include", cache: "no-store", signal,
        headers: input.method === "POST" ? {
          "Content-Type": "application/json", "X-CSRF-Token": context.context.credentialReference ?? "",
          ...(requestId ? { "Idempotency-Key": requestId } : {}),
        } : undefined,
        body,
      });
      current();
      const value: unknown = await response.json();
      current();
      if (!response.ok) {
        const detail = value && typeof value === "object" && "error" in value ? value.error : undefined;
        const message = detail && typeof detail === "object" && "message" in detail ? detail.message : undefined;
        throw new RequestError(typeof message === "string" ? message : "Agent work could not be confirmed.", response.status, value);
      }
      const result = input.decode(value);
      current();
      input.onOriginalPublication?.(response.headers.get("X-Agent-Original-Publication"));
      current();
      return result;
    },
  };
}
