import { connectedCommandSchema, sourceOperationReceiptSchema, sourceOriginalResultSchema, type ConnectedCommand } from "@airline/contracts";
import type { ContextLease } from "./context";
import type { NamingCapture } from "./protocol";
import type { OperationalTransport } from "./transport";

/** The provider identity derives from the unchanged tenant and original UUID. */
export async function sourceProviderOperationId(tenantId: string, operationId: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([tenantId, operationId]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
/** Existing archived v1 body identity uses canonical field order and its SHA-256 prefix. */
export async function sourceOriginalEnvelopeDigest(envelope: ConnectedCommand) {
  const input = connectedCommandSchema.parse(envelope);
  const encoded = JSON.stringify({ command: input.command, expectedRevision: input.expectedRevision, generation: input.generation,
    operationId: input.operationId, payload: { gate: input.payload.gate }, recordId: input.recordId });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(encoded));
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
/** No retry policy. Original observation and explicit safe Resume are distinct actions. */
export function createSourceOriginalClient(transport: OperationalTransport, workspaceId: string) {
  const root = `/platform/workspaces/${encodeURIComponent(workspaceId)}` as const;
  const original = (operationId: string) => `${root}/operations/${encodeURIComponent(operationId)}` as const;
  return {
    submit: (context: ContextLease, envelope: ConnectedCommand, naming: NamingCapture | null) => transport.request({ method: "POST", path: `${root}/commands`, context, body: connectedCommandSchema.parse(envelope), naming, decode: sourceOperationReceiptSchema.parse }),
    receipt: (context: ContextLease, operationId: string) => transport.request({ method: "GET", path: original(operationId), context, decode: sourceOperationReceiptSchema.parse }),
    original: (context: ContextLease, operationId: string) => transport.request({ method: "GET", path: `${original(operationId)}/original`, context, decode: sourceOriginalResultSchema.parse }),
    resume: (context: ContextLease, operationId: string) => transport.request({ method: "POST", path: `${original(operationId)}/resume`, context, body: {}, naming: null, decode: sourceOperationReceiptSchema.parse }),
  };
}
