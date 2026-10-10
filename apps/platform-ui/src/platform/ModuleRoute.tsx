import { Component, Suspense, lazy, type ReactNode } from "react";
import { Link, useLoaderData, useParams } from "react-router";
import { Button, Notice, Spinner } from "@airline/ui";
import { platform, usePlatform, workspaceContextKey, type GlobalModuleResult, type InvitationModuleResult, type ModuleResult, type PlatformState } from "./context";
import { ActiveGlobalModuleContext, ActiveModuleContext } from "./module-context";
import { modules } from "./modules";

class ModuleBoundary extends Component<{ children: ReactNode; label: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <ModuleFailure label={this.props.label} /> : this.props.children; }
}
export function ModuleFailure({ label, onRetry = () => location.reload() }: { label: string; onRetry?: () => void }) { return <section><h1 className="mb-4 text-xl font-semibold">{label} could not be opened</h1><Notice tone="danger" title="Application load failed">Try opening the application again. Your session and workspace are still available.</Notice><div className="mt-5 flex gap-3"><Button onClick={onRetry}>Retry application</Button><Link to="/">Return to overview</Link></div></section>; }
export function ModuleProblem({ status, problem, onRetry }: { status: ModuleResult["status"]; problem: string; onRetry?: () => void }) {
  return <Notice tone={status === "denied" ? "danger" : "warning"} title={status === "denied" ? "Application access denied" : status === "unavailable" ? "Application unavailable" : "Application request failed"}>{problem}{onRetry && <div className="mt-3"><Button variant="secondary" onClick={onRetry}>Try again</Button></div>}</Notice>;
}
// Cache component identities once. Current access refreshes must not remount them.
const compiledModules = modules.map(module => ({ ...module, Component: lazy(module.load) }));
function returnDestination(state: PlatformState) {
  const target = state.returnTarget;
  if (!target) return undefined;
  const workspace = state.bootstrap?.workspaces.find(value => value.id === target.workspaceId);
  const module = compiledModules.find(value => value.scope === "workspace" && value.id === target.moduleId);
  if (!module) return undefined;
  return { path: `/workspaces/${encodeURIComponent(target.workspaceId)}/${module.path}`, label: `Return to ${module.label}`, available: workspace?.modules.some(module => module.id === target.moduleId && module.status === "ready") ?? false };
}
export function ModuleRoute() {
  const result = useLoaderData<ModuleResult>(), state = usePlatform(), { workspaceId } = useParams();
  const workspace = state.bootstrap?.workspaces.find(value => value.id === workspaceId);
  if (result.problem) return <ModuleProblem status={result.status} problem={result.problem} onRetry={() => location.reload()} />;
  if (!workspace || workspace.id !== state.workspaceId || !result.admission || result.admission.workspace.id !== workspace.id) return <Notice tone="warning" title="Workspace access changed">Choose an authorized workspace to continue.</Notice>;
  const module = compiledModules.find(value => value.id === result.moduleId);
  if (!module || result.admission.module.id !== module.id) return <Notice tone="warning" title="Application unavailable">Choose an available application from your workspace.</Notice>;
  const decision = workspace.modules.find(value => value.id === module.id);
  if (decision?.status !== "ready") return <Notice tone={decision?.status === "denied" ? "danger" : "warning"} title={decision?.status === "denied" ? "Application access denied" : "Application unavailable"}>Current workspace access does not include this application. Choose another workspace or contact your administrator.</Notice>;
  const contextKey = JSON.stringify([platform.realm, workspaceContextKey(state.bootstrap!.identity.actorId, workspace, state.bootstrap!.csrfToken)]);
  const Module = module.Component;
  return <ActiveModuleContext.Provider value={{ runtime: platform.operatingHost.forWorkspace(workspace), operations: platform.operations, transport: platform.transport, naming: platform.operatingHost.namingForWorkspace(workspace), originals: platform.operatingHost.originals()!, featureStorage: platform.operatingHost.featureStorage(), workspace, actorId: state.bootstrap!.identity.actorId, contextKey, generation: state.generation, refreshAccess: () => platform.refresh() }}><ModuleBoundary key={`${contextKey}:${module.id}`} label={module.label}><Suspense fallback={<Spinner label={`Opening ${module.label}`} />}><Module /></Suspense></ModuleBoundary></ActiveModuleContext.Provider>;
}

/** Global modules use their admitted actor and module scope, without a workspace. */
export function GlobalModuleRoute() {
  const result = useLoaderData<GlobalModuleResult>(), state = usePlatform(), bootstrap = state.bootstrap;
  const module = compiledModules.find(value => value.scope === "global" && value.id === result.moduleId);
  const decision = bootstrap?.globalModules.find(value => value.id === result.moduleId);
  if (result.problem) return <ModuleProblem status={result.status} problem={result.problem} />;
  if (!bootstrap || !module || !result.admission || result.admission.scope !== "global" || result.admission.module.id !== module.id || decision?.status !== "ready") return <Notice tone={decision?.status === "denied" ? "danger" : "warning"} title={decision?.status === "denied" ? "Application access denied" : "Application unavailable"}>Current access does not include this application. Refresh access or contact your administrator.</Notice>;
  const contextKey = JSON.stringify([platform.realm, bootstrap.identity.actorId, bootstrap.csrfToken, module.id]), Module = module.Component;
  return <ActiveGlobalModuleContext.Provider value={{ moduleId: result.moduleId, identity: bootstrap.identity, contextKey, scopeRevision: JSON.stringify([decision.revision, platform.operations.capture().context]), purpose: "administration", selectScope: (tenantId, workspace) => platform.selectAdministrationScope(tenantId, workspace), returnDestination: returnDestination(state), operations: platform.operations, transport: platform.transport, refreshAccess: () => platform.refresh() }}><ModuleBoundary key={contextKey} label={module.label}><Suspense fallback={<Spinner label={`Opening ${module.label}`} />}><Module /></Suspense></ModuleBoundary></ActiveGlobalModuleContext.Provider>;
}

/** The same feature has a separate authenticated recipient purpose. */
export function InvitationModuleRoute() {
  const result = useLoaderData<InvitationModuleResult>(), state = usePlatform(), bootstrap = state.bootstrap;
  const module = compiledModules.find(value => value.id === "workspace-admin"), decision = bootstrap?.globalModules.find(value => value.id === "workspace-admin");
  if (result.problem) return <Notice tone="warning" title="Invitations unavailable">{result.problem}</Notice>;
  if (!bootstrap || !module || !result.admission || !decision?.available || !decision.rollout) return <Notice tone="warning" title="Invitations unavailable">Current application availability does not include invitation redemption. Refresh access or contact your administrator.</Notice>;
  const contextKey = JSON.stringify([platform.realm, bootstrap.identity.actorId, bootstrap.csrfToken, module.id, "invitation-redemption"]), Module = module.Component;
  return <ActiveGlobalModuleContext.Provider value={{ moduleId: "workspace-admin", identity: bootstrap.identity, contextKey, scopeRevision: JSON.stringify([decision.revision, platform.operations.capture().context]), purpose: "invitation-redemption", selectScope: () => {}, returnDestination: returnDestination(state), operations: platform.operations, transport: platform.transport, refreshAccess: () => platform.refresh() }}><ModuleBoundary key={contextKey} label="Invitations"><Suspense fallback={<Spinner label="Opening invitations" />}><Module /></Suspense></ModuleBoundary></ActiveGlobalModuleContext.Provider>;
}
