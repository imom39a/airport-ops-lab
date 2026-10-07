import { sourceCatalogSchema, sourceConnectionSchema, sourceSnapshotSchema, sourceComparisonSchema, sourcePreviewSchema, sourceChangedSchema, sourceTestSchema } from "@airline/contracts";
import type { ContextLease } from "./context";
import type { OperationalTransport } from "./transport";

export type PreparedSourceInput = { profileId: string; airlines: string[]; stations: string[]; capabilities: string[] };
export type SourceActivationInput = { capabilities?: string[]; replace?: boolean; reviewFingerprint?: string };
/** Configuration actions retain their developed non-receipt semantics. No implicit resend. */
export function createSourceClient(transport: OperationalTransport, workspaceId: string) {
  const root = `/platform/workspaces/${encodeURIComponent(workspaceId)}` as const;
  const path = (connectionId: string) => `${root}/connections/${encodeURIComponent(connectionId)}` as const;
  const get = <T,>(lease: ContextLease, url: `/${string}`, decode: (input: unknown) => T) => transport.request({ method: "GET", path: url, context: lease, decode });
  const post = <T,>(lease: ContextLease, url: `/${string}`, body: unknown, decode: (input: unknown) => T) => transport.request({ method: "POST", path: url, context: lease, body, naming: null, decode });
  return {
    catalog: (lease: ContextLease) => get(lease, `${root}/connections`, sourceCatalogSchema.parse),
    snapshot: (lease: ContextLease) => get(lease, `${root}/snapshot`, sourceSnapshotSchema.parse),
    connection: (lease: ContextLease, id: string) => get(lease, path(id), sourceConnectionSchema.parse),
    create: (lease: ContextLease, profileId: string) => post(lease, `${root}/connections`, { profileId }, sourceConnectionSchema.parse),
    test: (lease: ContextLease, id: string) => post(lease, `${path(id)}/test`, {}, sourceTestSchema.parse),
    preview: (lease: ContextLease, id: string) => post(lease, `${path(id)}/preview`, {}, sourcePreviewSchema.parse),
    sync: (lease: ContextLease, id: string) => post(lease, `${path(id)}/sync`, {}, sourceChangedSchema.parse),
    update: (lease: ContextLease, id: string, input: PreparedSourceInput) => post(lease, `${path(id)}/update`, input, sourceConnectionSchema.parse),
    rotate: (lease: ContextLease, id: string, secretRef: string) => post(lease, `${path(id)}/rotate`, { secretRef }, sourceConnectionSchema.parse),
    pause: (lease: ContextLease, id: string, input: { ingestionPaused?: boolean; dispatchPaused?: boolean }) => post(lease, `${path(id)}/pause`, input, sourceConnectionSchema.parse),
    comparison: (lease: ContextLease, id: string) => get(lease, `${path(id)}/comparison`, sourceComparisonSchema.parse),
    activate: (lease: ContextLease, id: string, input: SourceActivationInput = {}) => post(lease, `${path(id)}/activate`, input, sourceChangedSchema.parse),
    events: () => transport.url(`${root}/events`),
  };
}
