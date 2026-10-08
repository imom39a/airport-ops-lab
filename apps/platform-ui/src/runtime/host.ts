import type { ProductBootstrap, ProductWorkspace, ProductWorkspaceModuleId } from "@airline/contracts";
import type { ContextLease, OperationalTransport } from "@airline/operational-client";
import { OperatingRuntime } from "./operating-runtime";
import { OriginalOperations, type OriginalStorage } from "./originals";

/** Derive lifetimes from the shell's canonical identity; do not fetch identity again. */
export class OperatingHost {
  private identityKey = "";
  private receiptScopeKey = "";
  private owner: OriginalOperations | null = null;
  private active: { key: string; workspaceId: string; runtime: OperatingRuntime; modules: Set<ProductWorkspaceModuleId> } | null = null;
  constructor(private readonly options: { transport: OperationalTransport; captureIdentity: () => ContextLease; storage: OriginalStorage & Pick<Storage, "removeItem"> }) {}

  reconcile(bootstrap: ProductBootstrap | undefined, selectedWorkspaceId: string | undefined) {
    const identity = this.options.captureIdentity().context;
    const key = JSON.stringify([identity.realm, identity.actorId, identity.credentialReference]);
    if (key !== this.identityKey) {
      this.closeRuntime();
      this.identityKey = key;
      this.owner = identity.actorId ? new OriginalOperations({ realm: identity.realm, actorId: identity.actorId, transport: this.options.transport, capture: this.options.captureIdentity, storage: this.options.storage }) : null;
    }
    const receiptScopeKey = JSON.stringify(bootstrap?.workspaces.map(workspace => [this.workspaceKey(workspace), this.operatingModules(workspace).size > 0]).sort());
    if (receiptScopeKey !== this.receiptScopeKey) {
      this.owner?.forgetReceipts();
      this.receiptScopeKey = receiptScopeKey;
    }
    if (!this.active) return;
    const workspace = bootstrap?.workspaces.find(value => value.id === this.active!.workspaceId);
    if (!workspace || selectedWorkspaceId !== workspace.id || this.workspaceKey(workspace) !== this.active.key || !this.operatingModules(workspace).size) { this.closeRuntime(); return; }
    const current = this.operatingModules(workspace);
    for (const moduleId of this.active.modules) if (!current.has(moduleId)) this.active.runtime.withdrawModule(moduleId);
    this.active.modules = current;
  }

  private operatingModules(workspace: ProductWorkspace) {
    return new Set(workspace.modules.filter(module => (module.id === "home" || module.id === "passenger-desk") && module.status === "ready").map(module => module.id));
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
      this.active = { key, workspaceId: workspace.id, modules: this.operatingModules(workspace), runtime: new OperatingRuntime({ scope: { ...identity, tenantId: workspace.tenantId, workspaceId: workspace.id, visibilityVersion: workspace.visibilityVersion, sourceGeneration: workspace.sourceGeneration }, transport: this.options.transport, originals: this.owner, storage: this.options.storage }) };
    }
    return this.active.runtime;
  }

  originals() { return this.owner; }
  featureStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> { return this.options.storage; }
  private closeRuntime() { this.active?.runtime.dispose(); this.active = null; }
}
