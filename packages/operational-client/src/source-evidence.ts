import { sourceEvidenceSchema, sourceOriginalAuditSchema, sourceOriginalPageSchema, sourceRetentionPolicySchema, sourceRetentionResultSchema, type SourceRetentionPolicy } from "@airline/contracts";
import type { ContextLease } from "./context";
import type { OperationalTransport } from "./transport";

/** Observation and retention use their existing current SourceOriginals purpose. */
export function createSourceEvidenceClient(transport: OperationalTransport, workspaceId: string) {
  const root = `/platform/workspaces/${encodeURIComponent(workspaceId)}` as const;
  return {
    page: (context: ContextLease, cursor: string | null = null) => transport.request({ method: "GET", path: `${root}/operations?limit=20${cursor ? "&after=" + encodeURIComponent(cursor) : ""}`, context, decode: sourceOriginalPageSchema.parse }),
    audit: (context: ContextLease) => transport.request({ method: "GET", path: `${root}/audit?purpose=originals`, context, decode: sourceOriginalAuditSchema.parse }),
    diagnostics: (context: ContextLease) => transport.request({ method: "GET", path: `${root}/diagnostics`, context, decode: sourceEvidenceSchema.parse }),
    export: (context: ContextLease) => transport.request({ method: "GET", path: `${root}/export`, context, decode: sourceEvidenceSchema.parse }),
    retention: (context: ContextLease) => transport.request({ method: "GET", path: `${root}/retention`, context, decode: sourceRetentionResultSchema.parse }),
    saveRetention: (context: ContextLease, policy: SourceRetentionPolicy) => transport.request({ method: "POST", path: `${root}/retention`, context, body: sourceRetentionPolicySchema.parse(policy), naming: null, decode: sourceRetentionResultSchema.parse }),
  };
}
