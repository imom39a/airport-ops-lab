import {
  administrationAgentCatalogSchema, administrationTaskSchema, administrationTaskListSchema, administrationTaskStopAckSchema,
  administrationTaskCreateSchema, administrationTaskAnswerSchema, administrationTaskApproveSchema, administrationTaskExecuteSchema, administrationTaskStopSchema,
  type AgentAuthorityTarget,
} from "@airline/contracts";
import type { ContextLease, OperationalTransport } from "@airline/operational-client";

export function administrationAgentApi(transport: OperationalTransport) {
  const path = (id: string, action = ""): `/${string}` => `/platform/agent-tasks/${encodeURIComponent(id)}${action ? `/${action}` : ""}`;
  return {
    catalog: (context: ContextLease, target: AgentAuthorityTarget, signal: AbortSignal) => transport.request({ method: "GET", path: `/platform/agent-catalog?target=${encodeURIComponent(JSON.stringify(target))}`, context, signal, decode: administrationAgentCatalogSchema.parse }),
    list: (context: ContextLease, signal: AbortSignal) => transport.request({ method: "GET", path: "/platform/agent-tasks", context, signal, decode: administrationTaskListSchema.parse }),
    task: (context: ContextLease, id: string, signal: AbortSignal) => transport.request({ method: "GET", path: path(id), context, signal, decode: administrationTaskSchema.parse }),
    recover: (context: ContextLease, requestId: string, signal: AbortSignal) => transport.request({ method: "GET", path: `/platform/agent-requests/${encodeURIComponent(requestId)}`, context, signal, decode: administrationTaskSchema.parse }),
    create: (context: ContextLease, input: unknown, signal: AbortSignal) => transport.request({ method: "POST", path: "/platform/agent-tasks", body: administrationTaskCreateSchema.parse(input), naming: null, context, signal, decode: administrationTaskSchema.parse }),
    answer: (context: ContextLease, id: string, input: unknown, signal: AbortSignal) => transport.request({ method: "POST", path: path(id, "answer"), body: administrationTaskAnswerSchema.parse(input), naming: null, context, signal, decode: administrationTaskSchema.parse }),
    approve: (context: ContextLease, id: string, input: unknown, signal: AbortSignal) => transport.request({ method: "POST", path: path(id, "approve"), body: administrationTaskApproveSchema.parse(input), naming: null, context, signal, decode: administrationTaskSchema.parse }),
    execute: (context: ContextLease, id: string, input: unknown, signal: AbortSignal) => transport.request({ method: "POST", path: path(id, "execute"), body: administrationTaskExecuteSchema.parse(input), naming: null, context, signal, decode: administrationTaskSchema.parse }),
    stop: (context: ContextLease, id: string, input: unknown, signal: AbortSignal) => transport.request({ method: "POST", path: path(id, "stop"), body: administrationTaskStopSchema.parse(input), naming: null, context, signal, decode: administrationTaskStopAckSchema.parse }),
  };
}
