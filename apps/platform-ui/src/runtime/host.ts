import type { ProductBootstrap, ProductWorkspace } from "@airline/contracts";
import type { ContextLease, OperationalTransport } from "@airline/operational-client";
import { OperatingRuntime } from "./operating-runtime";
import { OriginalOperations, type OriginalStorage } from "./originals";

/** Derive lifetimes from the shell's canonical identity; do not fetch identity again. */
export class OperatingHost {
  private identityKey = "";
  private receiptScopeKey = "";
  private owner: OriginalOperations | null = null;
  private active: { key: string; workspaceId: string; runtime: OperatingRuntime } | null = null;
  constructor(private readonly options: { transport: OperationalTransport; captureIdentity: () => ContextLease; storage: OriginalStorage }) {}

  reconcile(bootstrap: ProductBootstrap | undefined, selectedWorkspaceId: string | undefined) {
    const identity = this.options.captureIdentity().context;
    const key = JSON.stringify([identity.realm, identity.actorId, identity.credentialReference]);
    if (key !== this.identityKey) {
      this.closeRuntime();
      this.identityKey = key;
      this.owner = identity.actorId ? new OriginalOperations({ realm: identity.realm, actorId: identity.actorId, transport: this.options.transport, capture: this.options.captureIdentity, storage: this.options.storage }) : null;
    }
    const receiptScopeKey = JSON.stringify(bootstrap?.workspaces.map(workspace => [this.workspaceKey(workspace), workspace.modules.find(module => module.id === "home")?.status]).sort());
    if (receiptScopeKey !== this.receiptScopeKey) {
      this.owner?.forgetReceipts();
      this.receiptScopeKey = receiptScopeKey;
    }
    if (!this.active) return;
    const workspace = bootstrap?.workspaces.find(value => value.id === this.active!.workspaceId);
    if (!workspace || selectedWorkspaceId !== workspace.id || this.workspaceKey(workspace) !== this.active.key || !workspace.modules.some(module => module.id === "home" && module.status === "ready")) this.closeRuntime();
  }

  private workspaceKey(workspace: ProductWorkspace) {
    return JSON.stringify([this.identityKey, workspace.id, workspace.tenantId, workspace.visibilityVersion, workspace.role, workspace.airlines, workspace.stations, workspace.capabilities, workspace.sourceGeneration]);
  }

  forWorkspace(workspace: ProductWorkspace): OperatingRuntime {
    const lease = this.options.captureIdentity(), identity = lease.context;
    if (!lease.isCurrent() || !identity.actorId || !identity.credentialReference || !this.owner) throw new Error("A current named identity is required for an operating workspace.");
    const key = this.workspaceKey(workspace);
    if (!this.active || this.active.key !== key) {
      this.closeRuntime();
      this.active = { key, workspaceId: workspace.id, runtime: new OperatingRuntime({ scope: { ...identity, tenantId: workspace.tenantId, workspaceId: workspace.id, visibilityVersion: workspace.visibilityVersion, sourceGeneration: workspace.sourceGeneration }, transport: this.options.transport, originals: this.owner, storage: this.options.storage }) };
    }
    return this.active.runtime;
  }

  originals() { return this.owner; }
  private closeRuntime() { this.active?.runtime.dispose(); this.active = null; }
}
