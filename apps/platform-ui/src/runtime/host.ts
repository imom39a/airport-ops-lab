import type { PlatformBootstrap, ProductWorkspace, ProductWorkspaceModuleId } from "@airline/contracts";
import type { ContextLease, OperationalTransport } from "@airline/operational-client";
import { OperatingRuntime, operatingRunStorageKey } from "./operating-runtime";
import { OriginalOperations, type OriginalStorage } from "./originals";
import { NamingController } from "./naming";

/** Derive lifetimes from the shell's canonical identity; do not fetch identity again. */
export class OperatingHost {
  private identityKey = "";
  private receiptScopeKey = "";
  private namingReceiptScopes = new Map<string, string>();
  private documentExiting = false;
  private readonly featureStore: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  private owner: OriginalOperations | null = null;
  private active: { key: string; workspaceId: string; runtime: OperatingRuntime; modules: Set<ProductWorkspaceModuleId> } | null = null;
  private naming: { key: string; workspaceId: string; controller: NamingController } | null = null;
  constructor(private readonly options: { transport: OperationalTransport; captureIdentity: () => ContextLease; captureWorkspace?: () => ContextLease; refreshAccess?: () => Promise<void>; storage: OriginalStorage & Pick<Storage, "removeItem"> }) {
    this.featureStore = {
      getItem: key => this.options.storage.getItem(key),
      setItem: (key, value) => this.options.storage.setItem(key, value),
      removeItem: key => { if (!this.documentExiting) this.options.storage.removeItem(key); },
    };
  }

  reconcile(bootstrap: PlatformBootstrap | undefined, selectedWorkspaceId: string | undefined) {
    const identity = this.options.captureIdentity().context;
    const key = JSON.stringify([identity.realm, identity.actorId, identity.credentialReference]);
    if (key !== this.identityKey) {
      this.closeRuntime();
      this.closeNaming();
      this.owner?.dispose();
      this.identityKey = key;
      this.namingReceiptScopes.clear();
      this.owner = identity.actorId ? new OriginalOperations({ realm: identity.realm, actorId: identity.actorId, transport: this.options.transport, capture: this.options.captureIdentity, storage: this.options.storage }) : null;
    }
    const receiptScopeKey = JSON.stringify(bootstrap?.workspaces.map(workspace => [this.workspaceKey(workspace), this.operatingModules(workspace).size > 0]).sort());
    if (receiptScopeKey !== this.receiptScopeKey) {
      this.owner?.forgetReceipts();
      this.receiptScopeKey = receiptScopeKey;
    }
    // Global original recovery can hold naming values without a mounted view.
    // Retire those observations when their current naming scope changes too.
    const namingReceiptScopes = new Map(bootstrap?.workspaces.map(workspace => [workspace.id, this.namingKey(workspace)]) ?? []);
    for (const [workspaceId, scope] of this.namingReceiptScopes) {
      if (namingReceiptScopes.get(workspaceId) !== scope) this.owner?.forgetNamingReceipts(workspaceId);
    }
    this.namingReceiptScopes = namingReceiptScopes;
    if (this.naming) {
      const workspace = bootstrap?.workspaces.find(value => value.id === this.naming!.workspaceId);
      if (!workspace || selectedWorkspaceId !== workspace.id || this.namingKey(workspace) !== this.naming.key) this.closeNaming();
      else this.naming.controller.setRegistryEnabled(workspace.modules.some(module => module.id === "client-naming" && module.status === "ready"));
    }
    if (!this.active) return;
    const workspace = bootstrap?.workspaces.find(value => value.id === this.active!.workspaceId);
    if (!workspace || selectedWorkspaceId !== workspace.id || this.workspaceKey(workspace) !== this.active.key || !this.operatingModules(workspace).size) { this.closeRuntime(); return; }
    const current = this.operatingModules(workspace);
    for (const moduleId of this.active.modules) if (!current.has(moduleId)) this.active.runtime.withdrawModule(moduleId);
    this.active.modules = current;
  }

  private operatingModules(workspace: ProductWorkspace) {
    return new Set(workspace.modules.filter(module => (module.id === "home" || module.id === "passenger-desk" || module.id === "lab" || module.id === "gate") && module.status === "ready").map(module => module.id));
  }

  private workspaceKey(workspace: ProductWorkspace) {
    return JSON.stringify([this.identityKey, workspace.id, workspace.tenantId, workspace.visibilityVersion, workspace.role, workspace.airlines, workspace.stations, workspace.capabilities, workspace.sourceGeneration]);
  }
  private namingKey(workspace: ProductWorkspace) { return JSON.stringify([this.workspaceKey(workspace), workspace.namingAccess]); }
  namingForWorkspace(workspace: ProductWorkspace): NamingController {
    const lease = this.options.captureIdentity(), identity = lease.context;
    if (!lease.isCurrent() || !identity.actorId || !identity.credentialReference || !this.owner || !this.options.captureWorkspace) throw new Error("A current workspace lease is required for client naming.");
    const key = this.namingKey(workspace);
    if (!this.naming || this.naming.key !== key) {
      this.closeNaming();
      this.naming = { key, workspaceId: workspace.id, controller: new NamingController({ realm: identity.realm, actorId: identity.actorId, tenantId: workspace.tenantId, workspaceId: workspace.id, transport: this.options.transport, capture: this.options.captureWorkspace, originals: this.owner, refreshAccess: this.options.refreshAccess }) };
    }
    this.naming.controller.setRegistryEnabled(workspace.modules.some(module => module.id === "client-naming" && module.status === "ready"));
    return this.naming.controller;
  }

  forWorkspace(workspace: ProductWorkspace): OperatingRuntime {
    const lease = this.options.captureIdentity(), identity = lease.context;
    if (!lease.isCurrent() || !identity.actorId || !identity.credentialReference || !this.owner) throw new Error("A current credential is required for an operating workspace.");
    const key = this.workspaceKey(workspace);
    if (this.options.captureWorkspace) this.namingForWorkspace(workspace);
    if (!this.active || this.active.key !== key) {
      this.closeRuntime();
      this.active = { key, workspaceId: workspace.id, modules: this.operatingModules(workspace), runtime: new OperatingRuntime({ scope: { ...identity, tenantId: workspace.tenantId, workspaceId: workspace.id, visibilityVersion: workspace.visibilityVersion, sourceGeneration: workspace.sourceGeneration }, transport: this.options.transport, originals: this.owner, storage: this.options.storage, creationKind: identity.realm === "demo" && workspace.role === "visitor-agent" ? "visitor" : "staff", captureNaming: this.options.captureWorkspace ? () => {
        if (!this.naming || this.naming.workspaceId !== workspace.id) throw Error("Refresh the current naming workspace before new work.");
        return this.naming.controller.capture();
      } : undefined }) };
    }
    return this.active.runtime;
  }

  /** The runtime a module already opened for this workspace. It never creates or replaces one. */
  activeRuntime(workspaceId: string): OperatingRuntime | null { return this.active?.workspaceId === workspaceId ? this.active.runtime : null; }
  originals() { return this.owner; }
  rememberedRun(workspace: ProductWorkspace) {
    const identity = this.options.captureIdentity();
    return identity.isCurrent() && identity.context.actorId ? this.options.storage.getItem(operatingRunStorageKey({ ...identity.context, workspaceId: workspace.id })) : null;
  }
  /** Document exit retires authority while retaining strictly scoped reload intent. */
  preserveFeatureIntentForDocumentExit() { this.documentExiting = true; }
  featureStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> { return this.featureStore; }
  private closeRuntime() { this.active?.runtime.dispose(); this.active = null; }
  private closeNaming() { if (this.naming) { this.owner?.forgetNamingReceipts(this.naming.workspaceId); this.naming.controller.dispose(); this.naming = null; } }
}
