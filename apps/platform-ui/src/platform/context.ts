import { useSyncExternalStore } from "react";
import type { ProductBootstrap, ProductGlobalModuleAdmission, ProductGlobalModuleId, ProductModuleAdmission, ProductWorkspaceModuleId, ProductWorkspace } from "@airline/contracts";
import { createOperationalTransport, OperationalContext, RequestError, StaleContextError } from "@airline/operational-client";
import { PlatformError, productApi } from "./api";
export interface PlatformState {
  phase: "loading" | "signed-out" | "ready" | "failed" | "unavailable";
  bootstrap?: ProductBootstrap;
  workspaceId?: string;
  checking: boolean;
  ending: boolean;
  message?: string;
  generation: number;
}
interface ModuleProblem { problem?: string; status?: "denied" | "unavailable" | "failed"; generation: number }
export interface ModuleResult extends ModuleProblem { scope: "workspace"; moduleId: ProductWorkspaceModuleId; admission?: ProductModuleAdmission }
export interface GlobalModuleResult extends ModuleProblem { scope: "global"; moduleId: ProductGlobalModuleId; admission?: ProductGlobalModuleAdmission }
/** Shell request epochs are separate from module mount identity and local intent. */
class PlatformContext {
  private state: PlatformState = { phase: "loading", checking: false, ending: false, generation: 0 };
  private listeners = new Set<() => void>();
  private requests = new Set<AbortController>();
  private bootPromise?: Promise<void>;
  private bootstrapRequest?: AbortController;
  private refreshSequence = 0;
  private operationalScope?: { scope: "workspace"; moduleId: ProductWorkspaceModuleId; workspaceId: string } | { scope: "global"; moduleId: ProductGlobalModuleId };
  readonly operations = new OperationalContext({ realm: "named", actorId: null, credentialReference: null, tenantId: null, workspaceId: null, runId: null, installationId: null, sourceGeneration: null, visibilityVersion: null, moduleId: null });
  readonly transport = createOperationalTransport({ realm: "named", csrfToken: () => this.state.bootstrap?.csrfToken ?? "" });
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.state;
  private publish(state: PlatformState) {
    const bootstrap = state.phase === "ready" ? state.bootstrap : undefined, scope = this.operationalScope;
    const workspace = scope?.scope === "workspace" ? bootstrap?.workspaces.find(value => value.id === scope.workspaceId) : undefined;
    const global = scope?.scope === "global" ? bootstrap?.globalModules.find(value => value.id === scope.moduleId) : undefined;
    this.operations.replace({ realm: "named", actorId: bootstrap?.identity.actorId ?? null, credentialReference: bootstrap?.csrfToken ?? null,
      tenantId: workspace?.tenantId ?? null, workspaceId: workspace?.id ?? null, runId: null, installationId: null, sourceGeneration: workspace?.sourceGeneration ?? null,
      visibilityVersion: global?.revision ?? (workspace ? workspaceContextKey(bootstrap!.identity.actorId, workspace, bootstrap!.csrfToken) : null), moduleId: scope?.moduleId ?? null });
    this.state = state; for (const listener of this.listeners) listener();
  }
  private advance() { for (const request of this.requests) request.abort(); this.requests.clear(); return this.state.generation + 1; }
  private fail(error: unknown, generation: number) {
    if (this.state.generation !== generation) return;
    const problem = error instanceof PlatformError ? error : new PlatformError(0, "REQUEST_FAILED", "The application could not connect. Try again.");
    this.publish({ phase: problem.status === 401 ? "signed-out" : problem.status === 503 ? "unavailable" : "failed", checking: false, ending: false, generation: this.advance(), message: problem.status === 401 ? undefined : problem.message });
  }
  restore = () => this.state.phase === "ready" ? Promise.resolve() : this.bootPromise ??= this.refresh(true).finally(() => { this.bootPromise = undefined; });
  async ensureReady() { if (this.state.phase === "loading") await this.restore(); }
  async refresh(initial = false) {
    this.bootstrapRequest?.abort();
    const sequence = ++this.refreshSequence;
    const generation = initial ? this.advance() : this.state.generation, request = new AbortController();
    this.bootstrapRequest = request; this.requests.add(request);
    this.publish(initial ? { phase: "loading", checking: true, ending: false, generation } : { ...this.state, checking: true, message: undefined, generation });
    try {
      const bootstrap = await productApi.bootstrap(request.signal);
      if (this.state.generation !== generation || sequence !== this.refreshSequence) return;
      const selected = this.state.workspaceId, stillAllowed = bootstrap.workspaces.some(workspace => workspace.id === selected);
      const previous = this.state.bootstrap, oldWorkspace = previous?.workspaces.find(workspace => workspace.id === selected), newWorkspace = bootstrap.workspaces.find(workspace => workspace.id === selected);
      const replaced = previous && (previous.identity.actorId !== bootstrap.identity.actorId || previous.csrfToken !== bootstrap.csrfToken || !!oldWorkspace && (!newWorkspace || workspaceContextKey(previous.identity.actorId, oldWorkspace, previous.csrfToken) !== workspaceContextKey(bootstrap.identity.actorId, newWorkspace, bootstrap.csrfToken)));
      this.publish({ phase: "ready", bootstrap, workspaceId: stillAllowed ? selected : undefined, checking: false, ending: false, generation: replaced ? this.advance() : generation, message: selected && !stillAllowed ? "Your workspace access changed. Choose another workspace or contact your administrator." : undefined });
    } catch (error) { if (!request.signal.aborted) this.fail(error, generation); }
    finally { this.requests.delete(request); if (this.bootstrapRequest === request) this.bootstrapRequest = undefined; }
  }
  select(workspaceId?: string) {
    this.operationalScope = undefined;
    const generation = this.advance(), allowed = this.state.bootstrap?.workspaces.some(workspace => workspace.id === workspaceId);
    this.publish({ ...this.state, workspaceId: allowed ? workspaceId : undefined, checking: false, message: undefined, generation });
  }
  async login(username: string, password: string) {
    const generation = this.advance(); this.publish({ phase: "signed-out", checking: false, ending: false, generation });
    await productApi.login(username, password);
    if (generation === this.state.generation) await this.refresh(true);
  }
  async logout() {
    const generation = this.advance();
    this.publish({ phase: "signed-out", checking: false, ending: true, generation });
    try { await productApi.logout(); if (this.state.generation === generation) this.publish({ phase: "signed-out", checking: false, ending: false, generation }); }
    catch { if (this.state.generation === generation) this.publish({ phase: "signed-out", checking: false, ending: false, generation, message: "Your session could not be ended. Retry signing out before leaving this workstation." }); }
  }
  async module(workspaceId: string, moduleId: ProductWorkspaceModuleId, signal: AbortSignal): Promise<ModuleResult> {
    await this.ensureReady();
    if (this.state.phase !== "ready") return { scope: "workspace", moduleId, generation: this.state.generation };
    if (!this.state.bootstrap?.workspaces.some(workspace => workspace.id === workspaceId)) return { scope: "workspace", moduleId, generation: this.state.generation, status: "denied", problem: "Your current access does not include this workspace." };
    if (this.state.workspaceId !== workspaceId) this.select(workspaceId);
    this.operationalScope = { scope: "workspace", moduleId, workspaceId }; this.publish(this.state);
    const generation = this.state.generation, request = new AbortController(); this.requests.add(request);
    const abort = () => request.abort(); signal.addEventListener("abort", abort, { once: true });
    try {
      const admission = await productApi.module(workspaceId, moduleId, request.signal);
      if (generation !== this.state.generation || request.signal.aborted) return { scope: "workspace", moduleId, generation };
      const bootstrap = this.state.bootstrap!;
      this.publish({ ...this.state, bootstrap: { ...bootstrap, workspaces: bootstrap.workspaces.map(workspace => workspace.id === workspaceId ? admission.workspace : workspace) } });
      return { scope: "workspace", moduleId, admission, generation };
    } catch (error) {
      if (generation !== this.state.generation || request.signal.aborted) return { scope: "workspace", moduleId, generation };
      if (error instanceof PlatformError && error.status === 401) { this.fail(error, generation); return { scope: "workspace", moduleId, generation }; }
      return { scope: "workspace", moduleId, generation, status: error instanceof PlatformError && error.status === 403 ? "denied" : error instanceof PlatformError && [404, 503].includes(error.status) ? "unavailable" : "failed", problem: error instanceof Error ? error.message : "The application could not connect. Try again." };
    } finally { this.requests.delete(request); signal.removeEventListener("abort", abort); }
  }
  async globalModule(moduleId: ProductGlobalModuleId, signal: AbortSignal): Promise<GlobalModuleResult> {
    await this.ensureReady();
    const generation = this.state.generation;
    if (this.state.phase !== "ready") return { scope: "global", moduleId, generation };
    this.operationalScope = { scope: "global", moduleId }; this.publish(this.state);
    const context = this.operations.capture();
    try {
      const admission = await productApi.globalModule(this.transport, context, signal);
      return { scope: "global", moduleId, admission, generation };
    } catch (error) {
      if (error instanceof StaleContextError || signal.aborted) return { scope: "global", moduleId, generation };
      if (error instanceof RequestError && error.status === 401) { this.fail(new PlatformError(401, "PRODUCT_SESSION_REQUIRED", error.message), generation); return { scope: "global", moduleId, generation }; }
      return { scope: "global", moduleId, generation, status: error instanceof RequestError && error.status === 403 ? "denied" : error instanceof RequestError && [404, 503].includes(error.status) ? "unavailable" : "failed", problem: error instanceof Error ? error.message : "The application could not connect. Try again." };
    }
  }
}
export const platform = new PlatformContext();
export const usePlatform = () => useSyncExternalStore(platform.subscribe, platform.snapshot);
export function workspaceContextKey(actorId: string, workspace: ProductWorkspace, credentialReference: string) {
  return JSON.stringify({ actorId, credentialReference, id: workspace.id, visibilityVersion: workspace.visibilityVersion, role: workspace.role, airlines: workspace.airlines, stations: workspace.stations, capabilities: workspace.capabilities, sourceGeneration: workspace.sourceGeneration, modules: workspace.modules });
}
