import { partyApprovalSchema, partyRequestSchema, partyReceiptSchema, partyOriginalResultSchema, partyActionContextSchema, type PartyRequest } from "@airline/contracts";
import type { ContextLease } from "./context";
import type { NamingCapture } from "./protocol";
import type { OperationalTransport } from "./transport";

/** Public Native party protocol. Recovery never creates a new identity or retries automatically. */
export function createPartyClient(transport: OperationalTransport, workspaceId: string) {
  const root = `/platform/workspaces/${encodeURIComponent(workspaceId)}` as const;
  return {
    context: (context: ContextLease, namespace: string) => transport.request({ method: "GET", path: `${root}/party-operations/context?namespace=${encodeURIComponent(namespace)}`, context, decode: partyActionContextSchema.parse }),
    approve: (context: ContextLease, connectionId: string, namespace: string, action: PartyRequest["action"]) => transport.request({ method: "POST", path: `${root}/connections/${encodeURIComponent(connectionId)}/party-approval?namespace=${encodeURIComponent(namespace)}`, context, body: { action }, naming: null, decode: partyApprovalSchema.parse }),
    submit: (context: ContextLease, request: PartyRequest, naming: NamingCapture | null) => transport.request({ method: "POST", path: `${root}/party-operations`, context, body: partyRequestSchema.parse(request), naming, decode: partyReceiptSchema.parse }),
    original: (context: ContextLease, operationId: string) => transport.request({ method: "GET", path: `${root}/party-operations/${encodeURIComponent(operationId)}/original`, context, decode: partyOriginalResultSchema.parse }),
  };
}
