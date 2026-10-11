import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { createMemoryRouter, RouterProvider, useLocation, useNavigate } from "react-router";
import { currentNamingSchema, namingRegistrySchema, operatingContextSchema, productBootstrapSchema, retainedOriginalIndexSchema, snapshotSchema, type CommandName, type OperatingContext, type ProductWorkspace, type SyntheticEnvironmentSummary, type Role } from "@airline/contracts";
import { installSnapshot, OperationalContext, RequestError, type CommandFeedback, type ContextLease, type OperationalTransport } from "@airline/operational-client";
import { Button, Notice } from "@airline/ui";
import { ShellView } from "../platform/Shell";
import { ActiveModuleContext, type ModuleContext } from "../platform/module-context";
import type { OperatingFrame, OperatingRuntimeController } from "../runtime/contracts";
import { OperatingSelection } from "../runtime/selection";
import { OriginalOperations } from "../runtime/originals";
import { NamingController } from "../runtime/naming";
import { catalogState } from "./fixtures";

const workspaceFixture: ProductWorkspace = {
  id: "catalog-workspace", tenantId: "catalog-tenant", name: "Synthetic Operations Lab", mode: "demo", role: "facilitator", airlines: ["LAB"], stations: ["JFK", "BOS"], sourceGeneration: 1, visibilityVersion: 1,
  modules: (["station-board", "home", "passenger-desk", "gate", "sources", "client-naming", "customer-fields", "lab"] as const).map(id => ({ id, available: true, authorized: true, rollout: true, status: "ready", revision: "catalog" })),
  namingAccess: { canAdmin: true, canRegister: true, administrationStations: ["JFK", "BOS"] },
};
export const catalogBootstrap = productBootstrapSchema.parse({ contractVersion: 1, identity: { userId: "catalog-user", actorId: "catalog-actor", name: "Taylor Example", username: "synthetic.operator" }, csrfToken: "synthetic-catalog-credential", expiresAt: "2026-10-11T00:00:00.000Z", tenants: [{ id: "catalog-tenant", name: "Demo Airline", role: "tenant-admin" }], workspaces: [workspaceFixture], globalModules: [{ id: "workspace-admin", available: true, authorized: true, rollout: true, status: "ready", revision: "catalog" }], revision: "catalog" });
export const catalogWorkspace = catalogBootstrap.workspaces[0]!;
export const catalogSnapshot = snapshotSchema.parse({ schemaVersion: 1, runId: catalogState.runId, cursor: { runId: catalogState.runId, sequence: 1 }, clock: { state: "paused", simulationTime: "2026-10-10T15:00:00.000Z", speed: 1 }, state: catalogState, run: { id: catalogState.runId, preset: "normal", kind: "staff", status: "active" } });
export const catalogNamingRegistry = namingRegistrySchema.parse({ contractVersion: 1, airports: catalogState.stations, terminals: [{ id: "catalog-terminal", station: "JFK", label: "4", alias: "T04" }], locations: [{ id: "catalog-location", station: "JFK", terminalId: "catalog-terminal", label: "B12", kind: "gate", alias: "B12XX" }], positions: [{ id: "catalog-position", tenantId: "catalog-tenant", station: "JFK", terminalId: "catalog-terminal", terminalLabel: "4", terminalAlias: "T04", locationId: "catalog-location", locationLabel: "B12", locationKind: "gate", locationAlias: "B12XX", position: 1, code: "JFKT04B12XXP01", lifecycle: "active", revision: 1 }], profiles: [{ id: "catalog-profile", tenantId: "catalog-tenant", kind: "fixed", code: "JFKT04B12XXP01", friendlyLabel: "Synthetic Gate desk", servicePositionId: "catalog-position", stations: ["JFK"], lifecycle: "active", revision: 1 }, { id: "catalog-portable", tenantId: "catalog-tenant", kind: "portable", code: "JFKPORTABLE001", friendlyLabel: "Synthetic portable desk", stations: ["JFK", "BOS"], lifecycle: "active", revision: 1 }], canAdmin: true, canRegister: true });
export const catalogCurrentNaming = currentNamingSchema.parse({ state: "named", reference: { browserReferenceId: "catalog-browser", bindingRevision: 1, associationId: "catalog-association", revision: 1 }, association: { associationId: "catalog-association", workspaceId: catalogWorkspace.id, revision: 1, profile: catalogNamingRegistry.profiles[0], position: catalogNamingRegistry.positions[0], station: "JFK", captureReference: "catalog-capture", browserReferenceId: "catalog-browser", bindingRevision: 1 } });
export const catalogScope = { realm: "named" as const, actorId: "catalog-actor", credentialReference: "synthetic-catalog-credential", tenantId: catalogWorkspace.tenantId, workspaceId: catalogWorkspace.id, runId: catalogSnapshot.runId, installationId: null, sourceGeneration: 1, visibilityVersion: 1, moduleId: "home" };
export const catalogActionMessage = "Storybook action recorded locally. No operational request was sent.";

export function memoryStorage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
}

/** Every read is explicitly supplied and decoded. Unexpected reads and all writes fail locally. */
export function catalogTransport(reads: Record<string, unknown> = {}): OperationalTransport {
  return {
    realm: "named", url: () => { throw Error("Catalog fixtures cannot open an event stream or network URL."); },
    async request(request) {
      request.context.signal.throwIfAborted(); request.signal?.throwIfAborted();
      if (!request.context.isCurrent()) throw Error("Catalog fixture retired.");
      const path = request.path.split("?")[0]!;
      const defaults: Record<string, unknown> = {
        [`/platform/workspaces/${catalogWorkspace.id}/client-naming`]: catalogNamingRegistry,
        [`/platform/workspaces/${catalogWorkspace.id}/client-naming/current`]: catalogCurrentNaming,
        "/runs/catalog-run/history": { schemaVersion: 1, runId: "catalog-run", reservationId: "catalog-reservation", flightLegId: "catalog-flight", entries: [{ operationId: "10000000-0000-4000-8000-000000000002", sequence: 1, command: "checkIn", actorId: "catalog-actor", actorKind: "employee", workstationId: "catalog-desk", simulationTime: "2026-10-10T15:00:00.000Z", wallTime: "2026-10-10T15:00:00.000Z", outcome: { status: "committed", code: "SYNTHETIC_ACCEPTED", message: "Synthetic traveller accepted." }, facts: [{ label: "Seat", value: "12A" }] }] },
        "/platform/view": { operator: true, deploymentMode: "shared", tenants: catalogBootstrap.tenants, workspaces: [catalogWorkspace] },
        "/platform/accounts": { accounts: [{ actorId: "catalog-member", name: "Jordan Example", username: "synthetic.employee", email: "jordan@example.invalid", enabled: true, authorizationRevision: 1 }], nextOffset: null },
        "/platform/accounts/audit": { entries: [{ actorId: "catalog-actor", subjectActorId: "catalog-member", action: "account.created", source: "live", created: Date.parse("2026-10-10T15:00:00Z") }] },
        [`/platform/tenants/${catalogWorkspace.tenantId}/accounts`]: { accounts: [{ actorId: "catalog-member", name: "Jordan Example", username: "synthetic.employee", email: "jordan@example.invalid", enabled: true, authorizationRevision: 1 }], nextOffset: null },
        [`/platform/tenants/${catalogWorkspace.tenantId}/audit`]: { entries: [{ workspaceId: catalogWorkspace.id, actorId: "catalog-actor", action: "workspace.created", subject: "Synthetic workspace", created: Date.parse("2026-10-10T15:00:00Z") }] },
        [`/platform/tenants/${catalogWorkspace.tenantId}/memberships`]: { memberships: [{ actorId: "catalog-actor", role: "tenant-admin", revoked: 0 }, { actorId: "catalog-member", role: "member", revoked: 0 }] },
        [`/platform/workspaces/${catalogWorkspace.id}/grants`]: { grants: [{ actorId: "catalog-actor", role: "facilitator", airlines: ["LAB"], stations: ["JFK"], version: 1, revoked: 0 }] },
        [`/platform/workspaces/${catalogWorkspace.id}/capability-catalog`]: { capabilities: [{ id: "flight.read", kind: "read" }, { id: "boarding.board", kind: "action" }] },
      };
      if (request.method !== "GET") throw new RequestError(catalogActionMessage, 422, {});
      const value = path in reads ? reads[path] : defaults[path];
      if (value === undefined) throw new RequestError(`No synthetic catalog fixture for ${path}.`, 404, {});
      return request.decode(structuredClone(value));
    },
  };
}

/** Story-only runtime. The production selection owner drives local search and navigation. */
export class CatalogRuntime implements OperatingRuntimeController {
  readonly selection = new OperatingSelection();
  private readonly scope = new OperationalContext(catalogScope);
  private listeners = new Set<() => void>();
  private resources = new Map<string, Set<() => void>>();
  private moduleStates = new Set<() => void>();
  private frame: OperatingFrame;
  constructor(role: Role = "facilitator", state = catalogState, training?: OperatingContext["training"], environments?: SyntheticEnvironmentSummary[]) {
    const environment = environments?.find(environment => environment.currentRunId === catalogState.runId);
    const snapshot = snapshotSchema.parse({ ...catalogSnapshot, state: environment ? {...state, flights:state.flights.map(flight => ({...flight,operatingCarrier:environment.carrier,displayFlight:environment.carrier+flight.flightNumber}))} : state });
    this.frame = { phase: "ready", environments, runs: [{ runId: snapshot.runId, preset: "normal", status: "active", role, createdAt: "2026-10-10T15:00:00.000Z" }], view: installSnapshot(snapshot), context: operatingContextSchema.parse({ ...catalogWorkspace, workspaceId: catalogWorkspace.id, runRole: role, canOperate: role !== "observer", ...(environment ? {airlines:[environment.carrier],environment:{id:environment.id,name:environment.name,lifecycle:environment.lifecycle,bindingGeneration:environment.generation,participationVersion:environment.participationVersion,participation:environment.participation,role}} : {}), ...(training ? { mode: "training", training } : {}) }), workstation: role === "observer" ? null : { workstationId: "catalog-desk", mode: "lobby", station: "JFK" }, connection: "Current", headSequence: 1, message: null };
    this.selection.reconcile(snapshot);
  }
  snapshot = () => this.frame;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<OperatingFrame>) { this.frame = { ...this.frame, ...patch }; for (const listener of this.listeners) listener(); }
  forPurpose = () => this;
  capture = () => this.scope.capture();
  isCurrent = (lease: ContextLease) => lease.isCurrent();
  refreshRuns = async () => {};
  refreshEnvironments = async () => {};
  selectEnvironment = async (_environmentId: string, _runId?: string) => { this.publish({ message: catalogActionMessage }); return null; };
  rememberedRun = () => this.frame.view!.snapshot.runId;
  attach = async () => {};
  refresh = async () => true;
  refreshTraining = async () => true;
  forgetTrainingComparison = () => {};
  private unavailable = async (): Promise<never> => { this.publish({ message: catalogActionMessage }); throw Error(catalogActionMessage); };
  create = this.unavailable;
  redeemRunInvitation = this.unavailable;
  createRunInvitation = this.unavailable;
  revokeRunMember = this.unavailable;
  applyTraining = this.unavailable;
  resolveTraining = this.unavailable;
  rejoin = this.unavailable;
  readRunExperiment = async () => JSON.stringify(this.frame.view!.snapshot, null, 2);
  readRunMembers = async () => ({ runId: catalogSnapshot.runId, workspaceId: catalogWorkspace.id, members: [{ actorId: "catalog-actor", role: "facilitator" as const, revoked: false }, { actorId: "catalog-observer", role: "observer" as const, revoked: false }] });
  register = async (mode: "lobby" | "gate", station: string) => {
    const workstation = { workstationId: "catalog-desk", mode, station };
    this.publish({ workstation }); return workstation;
  };
  search = async (draft: { q: string; kind: string }) => {
    const state = this.frame.view!.snapshot.state, query = draft.q.toLowerCase();
    return { flights: draft.kind === "pnr" ? [] : state.flights.filter(row => `${row.displayFlight} ${row.departureStation} ${row.arrivalStation}`.toLowerCase().includes(query)), reservations: draft.kind === "flight" ? [] : state.reservations.filter(row => row.locator.toLowerCase().includes(query)), passengers: state.passengers.filter(row => `${row.givenName} ${row.familyName}`.toLowerCase().includes(query)) };
  };
  command = async (_command: CommandName, _payload?: Record<string, unknown>, _expected?: Record<string, number>, feedback?: CommandFeedback) => { feedback?.failed?.(catalogActionMessage); this.publish({ message: catalogActionMessage }); return null; };
  resource = (moduleId: string) => {
    const controller = new AbortController(), lease = this.capture(), owned = new Set<() => void>();
    const dispose = () => { if (controller.signal.aborted) return; controller.abort(); for (const close of owned) close(); owned.clear(); this.resources.get(moduleId)?.delete(dispose); };
    const group = this.resources.get(moduleId) ?? new Set<() => void>(); group.add(dispose); this.resources.set(moduleId, group);
    return { capture: () => ({ context: { ...lease.context, moduleId }, signal: AbortSignal.any([lease.signal, controller.signal]), isCurrent: () => lease.isCurrent() && !controller.signal.aborted }), dispose, own: (close: () => void) => { owned.add(close); return () => { owned.delete(close); }; } };
  };
  retireResources = (moduleId: string) => { for (const close of [...this.resources.get(moduleId) ?? []]) close(); };
  ownModuleState = (_moduleId: string, close: () => void) => { this.moduleStates.add(close); return () => { this.moduleStates.delete(close); }; };
  withdrawModule = (moduleId: string) => this.retireResources(moduleId);
  pauseSubscription = () => {};
  dispose = () => { for (const moduleId of this.resources.keys()) this.retireResources(moduleId); for (const close of this.moduleStates) close(); this.scope.close(); this.listeners.clear(); };
}

export function createCatalogContext(options: { role?: Role; state?: typeof catalogState; reads?: Record<string, unknown>; connected?: boolean; training?: OperatingContext["training"]; environments?: SyntheticEnvironmentSummary[]; retained?: ReturnType<typeof retainedOriginalIndexSchema.parse> } = {}) {
  const runtime = new CatalogRuntime(options.role, options.state, options.training, options.environments), operations = new OperationalContext(catalogScope), storage = memoryStorage(), transport = catalogTransport(options.reads);
  if (options.retained) storage.setItem("airline-original-runs-v1:named:catalog-actor", JSON.stringify(retainedOriginalIndexSchema.parse(options.retained)));
  const originals = new OriginalOperations({ realm: "named", actorId: "catalog-actor", transport, capture: () => operations.capture(), storage });
  const naming = new NamingController({ realm: "named", actorId: "catalog-actor", tenantId: catalogWorkspace.tenantId, workspaceId: catalogWorkspace.id, transport, capture: () => operations.capture(), originals });
  const context: ModuleContext = { runtime, naming, operations, originals, transport, featureStorage: storage, workspace: { ...catalogWorkspace, ...(options.connected ? { mode: "connected" } : {}) }, actorId: "catalog-actor", contextKey: "synthetic-catalog", generation: 1, refreshAccess: async () => {} };
  return { context, originals, dispose: () => { runtime.dispose(); naming.dispose(); originals.dispose(); operations.close(); } };
}
const CatalogContent = createContext<ReactNode>(null);
function CatalogRouteContent() { return useContext(CatalogContent); }
function CatalogNavigation({ initialPath }: { initialPath: string }) {
  const location = useLocation(), navigate = useNavigate();
  return <Notice title="Local navigation preview">Selected {location.pathname}{location.search}. Open the matching App entry to review that screen.<div className="mt-3"><Button variant="secondary" onClick={() => navigate(initialPath, { replace: true })}>Return to story</Button></div></Notice>;
}
export function CatalogEnvironment({ children, path = "/", route = "/*", options, consoleFrame = false, fullscreen = false }: { children: ReactNode; path?: string; route?: string; options?: Parameters<typeof createCatalogContext>[0]; consoleFrame?: boolean; fullscreen?: boolean }) {
  const [owner] = useState(() => createCatalogContext(options));
  const [router] = useState(() => createMemoryRouter([{ path: route, element: <ActiveModuleContext.Provider value={owner.context}><div className={consoleFrame || fullscreen ? undefined : "space-y-6"}>{!consoleFrame && !fullscreen && <Notice title="Synthetic catalog preview">Controls, search and navigation use local fixtures. Operational actions report local feedback.</Notice>}<CatalogRouteContent /></div></ActiveModuleContext.Provider> }, ...(route === "/*" ? [] : [{ path: "*", element: <CatalogNavigation initialPath={path} /> }])], { initialEntries: [path] }));
  useEffect(() => () => { router.dispose(); owner.dispose(); }, [owner, router]);
  return <CatalogContent.Provider value={consoleFrame ? <ShellView state={{ phase: "ready", bootstrap: catalogBootstrap, workspaceId: catalogWorkspace.id, checking: false, ending: false, generation: 1 }} realm="named" onRefresh={() => {}} onLogout={() => {}} onSelect={() => {}}>{children}</ShellView> : children}><RouterProvider router={router} /></CatalogContent.Provider>;
}
