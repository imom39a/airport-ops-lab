export type ClientRealm = "named" | "demo";

/** Client intent scope. These values never confer server authority. */
export type ClientContext = {
  realm: ClientRealm;
  actorId: string | null;
  credentialReference: string | null;
  tenantId: string | null;
  workspaceId: string | null;
  runId: string | null;
  installationId: string | null;
  sourceGeneration: number | null;
  visibilityVersion: string | number | null;
  moduleId: string | null;
  environmentId?: string | null;
  environmentBindingGeneration?: number | null;
  environmentParticipationVersion?: number | null;
};
export type ContextLease = {
  readonly context: Readonly<ClientContext>;
  readonly signal: AbortSignal;
  isCurrent(): boolean;
};
export class StaleContextError extends Error {
  constructor() {
    super("The original client context is no longer current.");
    this.name = "StaleContextError";
  }
}
const key = (context: ClientContext) => JSON.stringify([
  context.realm, context.actorId, context.credentialReference, context.tenantId,
  context.workspaceId, context.runId, context.installationId,
  context.sourceGeneration, context.visibilityVersion, context.moduleId, context.environmentId, context.environmentBindingGeneration, context.environmentParticipationVersion,
]);

/** Projection lifetime only. Original operation recovery is retained separately. */
export class OperationalContext {
  private value: Readonly<ClientContext>;
  private controller = new AbortController();
  private revision = 0;
  private closed = false;
  constructor(context: ClientContext) {
    this.value = Object.freeze({ ...context });
  }
  replace(context: ClientContext) {
    if (this.closed) throw new StaleContextError();
    if (key(context) === key(this.value)) return;
    this.controller.abort();
    this.controller = new AbortController();
    this.revision++;
    this.value = Object.freeze({ ...context });
  }
  capture(): ContextLease {
    const revision = this.revision;
    return {
      context: this.value,
      signal: this.controller.signal,
      isCurrent: () => !this.closed && revision === this.revision,
    };
  }
  close() {
    this.closed = true;
    this.controller.abort();
  }
}
