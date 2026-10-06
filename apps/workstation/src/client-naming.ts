export type NamingCapture = { associationId: string; captureReference: string };
const contexts = new Map<string, NamingCapture>();
export const namingReferenceKey = (workspaceId: string) => `airline-client-association-v1:${workspaceId}`;
export const namingCaptureKey = (requestKey: string) => `airline-client-capture-v1:${requestKey}`;

export function rememberNaming(workspaceId: string, capture: NamingCapture | null) {
  if (capture) {
    contexts.set(workspaceId, { associationId: capture.associationId, captureReference: capture.captureReference });
    localStorage.setItem(namingReferenceKey(workspaceId), capture.associationId);
  } else contexts.delete(workspaceId);
}

export function rememberReference(workspaceId: string, reference: string | null) {
  const previous = localStorage.getItem(namingReferenceKey(workspaceId));
  if (reference) localStorage.setItem(namingReferenceKey(workspaceId), reference);
  else localStorage.removeItem(namingReferenceKey(workspaceId));
  if (previous !== reference || !reference) contexts.delete(workspaceId);
}

/** Snapshot transport context before submission. Cached references confer no authority. */
export function captureNaming(workspaceId: string): NamingCapture | null {
  if (!workspaceId) return null;
  const reference = localStorage.getItem(namingReferenceKey(workspaceId));
  const current = contexts.get(workspaceId);
  if (!reference) return null;
  return current?.associationId === reference ? { ...current } : { associationId: reference, captureReference: "" };
}

export function namingHeaders(capture: NamingCapture | null): Record<string, string> {
  return capture ? { "X-Client-Association": capture.associationId, "X-Client-Context": capture.captureReference } : {};
}
