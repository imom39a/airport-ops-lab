import type { IncomingMessage } from "node:http";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { OpenFeature, InMemoryProvider, NOOP_PROVIDER, type Provider, type EvaluationContext } from "@openfeature/server-sdk";
import { z } from "zod";
import { FULL_RUN_READ_CAPABILITIES } from "@airline/contracts";
import type { DemoBootstrap, ProductBootstrap, ProductGlobalModuleAdmission, ProductInvitationAdmission, ProductModuleAdmission, ProductModuleDecision, ProductWorkspace } from "@airline/contracts";
import { digest, HttpError } from "./auth.js";
import { ProductIdentity, type ProductPrincipal } from "./product-identity.js";
import { Tenancy, DEMO_WORKSPACE, type TenantSession, type WorkspaceAccess } from "./tenancy.js";
import type { CredentialAuthority } from "./credential-authority.js";

const moduleOverride = z.strictObject({ available: z.boolean().optional(), enabled: z.boolean().optional() });
const configuration = z.strictObject({ stationBoard: z.strictObject({
  available: z.boolean().default(true), enabled: z.boolean().default(false),
  tenants: z.record(z.string().min(1).max(160), moduleOverride).refine(value => Object.keys(value).length <= 200).default({}),
}).default({ available: true, enabled: false, tenants: {} }),
  home: z.strictObject({ available: z.boolean().default(true), enabled: z.boolean().default(false), tenants: z.record(z.string().min(1).max(160), moduleOverride).refine(value => Object.keys(value).length <= 200).default({}) }).default({ available: true, enabled: false, tenants: {} }),
  lab: z.strictObject({ available: z.boolean().default(true), enabled: z.boolean().default(false), tenants: z.record(z.string().min(1).max(160), moduleOverride).refine(value => Object.keys(value).length <= 200).default({}) }).default({ available: true, enabled: false, tenants: {} }),
  sources: z.strictObject({ available: z.boolean().default(true), enabled: z.boolean().default(false), tenants: z.record(z.string().min(1).max(160), moduleOverride).refine(value => Object.keys(value).length <= 200).default({}) }).default({ available: true, enabled: false, tenants: {} }),
  passengerDesk: z.strictObject({ available: z.boolean().default(true), enabled: z.boolean().default(false), tenants: z.record(z.string().min(1).max(160), moduleOverride).refine(value => Object.keys(value).length <= 200).default({}) }).default({ available: true, enabled: false, tenants: {} }),
  gate: z.strictObject({ available: z.boolean().default(true), enabled: z.boolean().default(false), tenants: z.record(z.string().min(1).max(160), moduleOverride).refine(value => Object.keys(value).length <= 200).default({}) }).default({ available: true, enabled: false, tenants: {} }),
  clientNaming: z.strictObject({ available: z.boolean().default(true), enabled: z.boolean().default(false), tenants: z.record(z.string().min(1).max(160), moduleOverride).refine(value => Object.keys(value).length <= 200).default({}) }).default({ available: true, enabled: false, tenants: {} }),
  customerFields: z.strictObject({ available: z.boolean().default(true), enabled: z.boolean().default(false), tenants: z.record(z.string().min(1).max(160), moduleOverride).refine(value => Object.keys(value).length <= 200).default({}) }).default({ available: true, enabled: false, tenants: {} }),
  agentWork: z.strictObject({ available: z.boolean().default(true), enabled: z.boolean().default(false), tenants: z.record(z.string().min(1).max(160), moduleOverride).refine(value => Object.keys(value).length <= 200).default({}) }).default({ available: true, enabled: false, tenants: {} }),
  workspaceAdmin: z.strictObject({ available: z.boolean().default(true), enabled: z.boolean().default(false) }).default({ available: true, enabled: false }),
});
type Configuration = z.infer<typeof configuration>;
export interface ProductPlatformConfig {
  /** Operator-owned JSON, atomically replaced. Never an HTTP input. */
  configurationPath?: string;
  /** External OpenFeature provider seam; the server still owns availability and grants. */
  rolloutProvider?: Provider;
}
export const STATION_UI_FLAG = "ui.station-board";
export const ADMINISTRATION_UI_FLAG = "ui.workspace-admin";
export const HOME_UI_FLAG = "ui.home";
export const SOURCES_UI_FLAG = "ui.sources";
export const PASSENGER_UI_FLAG = "ui.passenger-desk";
export const LAB_UI_FLAG = "ui.lab";
export const GATE_UI_FLAG = "ui.gate";
export const AGENT_WORK_UI_FLAG = "ui.agent-work";
export type OperatingModuleId = "home" | "passenger-desk" | "lab" | "gate";
export const CLIENT_NAMING_UI_FLAG = "ui.client-naming";
export const CUSTOMER_FIELDS_UI_FLAG = "ui.customer-fields";
export interface HomeAdmission { credential: CredentialAuthority; access: WorkspaceAccess; view: ProductModuleAdmission }
export interface SourcesAdmission { credential: CredentialAuthority; access: WorkspaceAccess; view: ProductModuleAdmission }
/** Original observation retains current domain scope independently of new-submission rollout. */
export interface SourceOriginalsAdmission { credential: CredentialAuthority; access: WorkspaceAccess; revision: string }
export interface AdministrationAdmission {
  credential: CredentialAuthority;
  view: ProductGlobalModuleAdmission;
}
export interface InvitationAdmission { credential: CredentialAuthority; view: ProductInvitationAdmission }
// The SDK only offers process-wide clear/close. Replacing this service's provider
// releases its resources without touching another live service. Reuse idle domains.
const idleDomains: string[] = [];

class ConfigurationProvider extends InMemoryProvider {
  constructor(private readonly readConfiguration: () => Promise<Configuration>) { super({}); }
  override async resolveBooleanEvaluation(key: string, defaultValue: boolean, context?: EvaluationContext) {
    if (key === SOURCES_UI_FLAG) { const config = (await this.readConfiguration()).sources, tenant = typeof context?.tenantId === "string" ? config.tenants[context.tenantId] : undefined; return { value: tenant?.enabled ?? config.enabled, reason: tenant?.enabled === undefined ? "STATIC" : "TARGETING_MATCH" }; }
    if (key === CLIENT_NAMING_UI_FLAG) { const config = (await this.readConfiguration()).clientNaming, tenant = typeof context?.tenantId === "string" ? config.tenants[context.tenantId] : undefined; return { value: tenant?.enabled ?? config.enabled, reason: tenant?.enabled === undefined ? "STATIC" : "TARGETING_MATCH" }; }
    if (key === CUSTOMER_FIELDS_UI_FLAG) { const config = (await this.readConfiguration()).customerFields, tenant = typeof context?.tenantId === "string" ? config.tenants[context.tenantId] : undefined; return { value: tenant?.enabled ?? config.enabled, reason: tenant?.enabled === undefined ? "STATIC" : "TARGETING_MATCH" }; }
    if (key === HOME_UI_FLAG) { const config=(await this.readConfiguration()).home,tenant=typeof context?.tenantId==="string"?config.tenants[context.tenantId]:undefined;return {value:tenant?.enabled??config.enabled,reason:tenant?.enabled===undefined?"STATIC":"TARGETING_MATCH"}; }
    if (key === LAB_UI_FLAG) { const config=(await this.readConfiguration()).lab,tenant=typeof context?.tenantId==="string"?config.tenants[context.tenantId]:undefined;return {value:tenant?.enabled??config.enabled,reason:tenant?.enabled===undefined?"STATIC":"TARGETING_MATCH"}; }
    if (key === PASSENGER_UI_FLAG) { const config=(await this.readConfiguration()).passengerDesk,tenant=typeof context?.tenantId==="string"?config.tenants[context.tenantId]:undefined;return {value:tenant?.enabled??config.enabled,reason:tenant?.enabled===undefined?"STATIC":"TARGETING_MATCH"}; }
    if (key === GATE_UI_FLAG) { const config=(await this.readConfiguration()).gate,tenant=typeof context?.tenantId==="string"?config.tenants[context.tenantId]:undefined;return {value:tenant?.enabled??config.enabled,reason:tenant?.enabled===undefined?"STATIC":"TARGETING_MATCH"}; }
    if (key === AGENT_WORK_UI_FLAG) { const config = (await this.readConfiguration()).agentWork, tenant = typeof context?.tenantId === "string" ? config.tenants[context.tenantId] : undefined; return { value: tenant?.enabled ?? config.enabled, reason: tenant?.enabled === undefined ? "STATIC" : "TARGETING_MATCH" }; }
    if (key === ADMINISTRATION_UI_FLAG) return { value: (await this.readConfiguration()).workspaceAdmin.enabled, reason: "STATIC" };
    if (key !== STATION_UI_FLAG) return { value: defaultValue, reason: "DEFAULT" };
    const config = (await this.readConfiguration()).stationBoard;
    const tenant = typeof context?.tenantId === "string" ? config.tenants[context.tenantId] : undefined;
    return { value: tenant?.enabled ?? config.enabled, reason: tenant?.enabled === undefined ? "STATIC" : "TARGETING_MATCH" };
  }
}

/** Shared module availability. Each route supplies its one canonical credential realm. */
export class ProductPlatform {
  private readonly domain = idleDomains.pop() ?? `airline-product-${randomUUID()}`;
  private readonly flags = OpenFeature.getClient(this.domain);
  private closed = false;
  private constructor(private readonly productIdentity: ProductIdentity | undefined, private readonly tenancy: Tenancy, private readonly config: ProductPlatformConfig, private readonly isOperator: (actorId: string) => boolean) {}
  private get identity() {
    if (!this.productIdentity) throw new HttpError(503, "PRODUCT_IDENTITY_DISABLED", "Application sign-in is not configured.");
    return this.productIdentity;
  }
  static async create(identity: ProductIdentity | undefined, tenancy: Tenancy, config: ProductPlatformConfig = {}, isOperator: (actorId: string) => boolean = () => false) {
    const platform = new ProductPlatform(identity, tenancy, config, isOperator);
    try {
      await platform.readConfiguration(); // Invalid deployment configuration fails before listening.
      await OpenFeature.setProviderAndWait(platform.domain, config.rolloutProvider ?? new ConfigurationProvider(() => platform.readConfiguration()));
      return platform;
    } catch (error) { await platform.close(); throw error; }
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    await OpenFeature.setProviderAndWait(this.domain, NOOP_PROVIDER);
    idleDomains.push(this.domain);
  }
  private async readConfiguration(): Promise<Configuration> {
    if (!this.config.configurationPath) return configuration.parse({});
    try {
      const content = await readFile(this.config.configurationPath, "utf8");
      if (Buffer.byteLength(content) > 65536) throw new Error("Configuration too large.");
      return configuration.parse(JSON.parse(content));
    } catch {
      throw new HttpError(503, "PLATFORM_CONFIGURATION_UNAVAILABLE", "Application availability cannot be confirmed. Try again or contact your operator.");
    }
  }
  private current(principal: ProductPrincipal, workspaceId: string): WorkspaceAccess {
    if (this.closed) throw new HttpError(503, "SERVICE_STOPPING", "The service is stopping.");
    const actor = this.identity.assertCurrent(principal);
    if (workspaceId === DEMO_WORKSPACE) throw new HttpError(403, "WORKSPACE_SCOPE_REQUIRED", "A current workspace grant is required.");
    return this.tenancy.access(workspaceId, actor, "read");
  }
  private accessRevision(access: WorkspaceAccess) { return digest(JSON.stringify(access)); }
  private currentCredential(credential: CredentialAuthority, workspaceId: string): WorkspaceAccess {
    if (this.closed) throw new HttpError(503, "SERVICE_STOPPING", "The service is stopping.");
    if (credential.reference.realm === "product" && workspaceId === DEMO_WORKSPACE)
      throw new HttpError(403, "WORKSPACE_SCOPE_REQUIRED", "Select your explicitly granted workspace.");
    return this.tenancy.access(workspaceId, credential.current(), "read");
  }
  private async decisions(principal: ProductPrincipal, workspaceId: string): Promise<{ workspace: ProductWorkspace; access: WorkspaceAccess }> {
    return this.workspaceDecisions(() => this.current(principal, workspaceId));
  }
  private async workspaceDecisions(readCurrent: () => WorkspaceAccess): Promise<{ workspace: ProductWorkspace; access: WorkspaceAccess }> {
    const access = readCurrent(), workspaceId = access.id, captured = this.accessRevision(access);
    const config = await this.readConfiguration();
    const flag = await this.flags.getBooleanDetails(STATION_UI_FLAG, false, { targetingKey: access.actorId, tenantId: access.tenantId, workspaceId });
    if (flag.errorCode) throw new HttpError(503, "MODULE_ROLLOUT_UNAVAILABLE", "Application availability cannot be confirmed. Try again.");
    const latestConfig = await this.readConfiguration();
    const current = readCurrent();
    if (this.accessRevision(current) !== captured || JSON.stringify(config) !== JSON.stringify(latestConfig))
      throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Workspace access changed. Refresh the current view.");
    const available = config.stationBoard.tenants[current.tenantId]?.available ?? config.stationBoard.available;
    const authorized = current.id === DEMO_WORKSPACE || !!current.capabilities?.includes("flight.read");
    const rollout = flag.value;
    const module: ProductModuleDecision<"station-board"> = {
      id: "station-board", available, authorized, rollout,
      status: !authorized ? "denied" : !available ? "unavailable" : !rollout ? "withdrawn" : "ready",
      revision: digest(JSON.stringify({ available, authorized, rollout })),
    };
    const { actorId: _actor, canAdmin: _admin, canOperate: _operate, ...view } = current;
    const home = await this.operatingDecision(readCurrent, "home");
    const passenger = await this.operatingDecision(readCurrent, "passenger-desk");
    const lab = await this.operatingDecision(readCurrent, "lab");
    const gate = await this.operatingDecision(readCurrent, "gate");
    if(this.accessRevision(home.access)!==captured||this.accessRevision(passenger.access)!==captured||this.accessRevision(lab.access)!==captured||this.accessRevision(gate.access)!==captured||JSON.stringify(config)!==JSON.stringify(await this.readConfiguration())) throw new HttpError(409,"VIEW_REPLACEMENT_REQUIRED","Workspace access changed. Refresh the current view.");
    const sources = await this.sourcesDecision(readCurrent);
    if (this.accessRevision(sources.access) !== captured || JSON.stringify(config) !== JSON.stringify(await this.readConfiguration())) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Workspace access changed. Refresh the current view.");
    const naming = await this.namingDecision(readCurrent);
    if (this.accessRevision(naming.access) !== captured || JSON.stringify(config) !== JSON.stringify(await this.readConfiguration())) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Workspace access changed. Refresh the current view.");
    const fields = await this.fieldsDecision(readCurrent);
    if (this.accessRevision(fields.access) !== captured || JSON.stringify(config) !== JSON.stringify(await this.readConfiguration())) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Workspace access changed. Refresh the current view.");
    const agentWork = await this.agentWorkDecision(readCurrent);
    if (this.accessRevision(agentWork.access) !== captured || JSON.stringify(config) !== JSON.stringify(await this.readConfiguration())) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Workspace access changed. Refresh the current view.");
    return { workspace: { ...view, namingAccess: naming.view.workspace.namingAccess, modules: [module,home.view.module,passenger.view.module,lab.view.module,gate.view.module,sources.view.module,naming.view.module,fields.view.module,agentWork.view.module] }, access: agentWork.access };
  }
  private async agentWorkDecision(readCurrent: () => WorkspaceAccess) {
    const access = readCurrent(), captured = this.accessRevision(access), config = (await this.readConfiguration()).agentWork;
    const flag = await this.flags.getBooleanDetails(AGENT_WORK_UI_FLAG, false, { targetingKey: access.actorId, tenantId: access.tenantId, workspaceId: access.id });
    if (flag.errorCode) throw new HttpError(503, "MODULE_ROLLOUT_UNAVAILABLE", "Application availability cannot be confirmed. Try again.");
    const latestConfig = (await this.readConfiguration()).agentWork, current = readCurrent();
    if (this.accessRevision(current) !== captured || JSON.stringify(config) !== JSON.stringify(latestConfig)) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Workspace access changed. Refresh the current view.");
    // Native workspace visibility grants no AI scope, tool access, or delegation authority.
    const authorized = current.id !== DEMO_WORKSPACE && !!this.productIdentity?.namedAccount(current.actorId)?.enabled;
    const available = config.tenants[current.tenantId]?.available ?? config.available;
    const module: ProductModuleDecision<"agent-work"> = { id: "agent-work", available, authorized, rollout: flag.value,
      status: !authorized ? "denied" : !available ? "unavailable" : !flag.value ? "withdrawn" : "ready", revision: digest(JSON.stringify({ available, authorized, rollout: flag.value })) };
    const { actorId: _actor, canAdmin: _admin, canOperate: _operate, ...workspace } = current;
    const view: ProductModuleAdmission = { contractVersion: 1, workspace: { ...workspace, modules: [module] }, module, revision: digest(JSON.stringify({ workspace, module })) };
    return { access: current, view };
  }
  private async fieldsDecision(readCurrent: () => WorkspaceAccess) {
    const access = readCurrent(), captured = this.accessRevision(access), config = (await this.readConfiguration()).customerFields;
    const flag = await this.flags.getBooleanDetails(CUSTOMER_FIELDS_UI_FLAG, false, { targetingKey: access.actorId, tenantId: access.tenantId, workspaceId: access.id });
    if (flag.errorCode) throw new HttpError(503, "MODULE_ROLLOUT_UNAVAILABLE", "Application availability cannot be confirmed. Try again.");
    const latestConfig = (await this.readConfiguration()).customerFields, current = readCurrent();
    if (this.accessRevision(current) !== captured || JSON.stringify(config) !== JSON.stringify(latestConfig)) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Workspace access changed. Refresh the current view.");
    // Opening metadata confers none of the explicit installation projection or action rights.
    const authorized = current.id === DEMO_WORKSPACE || current.canAdmin || !!current.capabilities?.some(capability => capability.endsWith(".read"));
    const available = config.tenants[current.tenantId]?.available ?? config.available;
    const module: ProductModuleDecision<"customer-fields"> = { id: "customer-fields", available, authorized, rollout: flag.value,
      status: !authorized ? "denied" : !available ? "unavailable" : !flag.value ? "withdrawn" : "ready", revision: digest(JSON.stringify({ available, authorized, rollout: flag.value })) };
    const { actorId: _actor, canAdmin: _admin, canOperate: _operate, ...workspace } = current;
    const view: ProductModuleAdmission = { contractVersion: 1, workspace: { ...workspace, modules: [module] }, module, revision: digest(JSON.stringify({ workspace, module })) };
    return { access: current, view };
  }
  async admitFields(credential: CredentialAuthority, workspaceId: string): Promise<SourcesAdmission> {
    const decision = await this.fieldsDecision(() => this.currentCredential(credential, workspaceId));
    this.requireReady(decision.view.module);
    return { credential, ...decision };
  }
  async revalidateFields(admission: SourcesAdmission) {
    const latest = await this.admitFields(admission.credential, admission.access.id);
    if (latest.view.revision !== admission.view.revision) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Fields access changed. Refresh the current view.");
    return latest;
  }
  private async sourcesDecision(readCurrent: () => WorkspaceAccess) {
    const access = readCurrent(), captured = this.accessRevision(access), config = (await this.readConfiguration()).sources;
    const flag = await this.flags.getBooleanDetails(SOURCES_UI_FLAG, false, { targetingKey: access.actorId, tenantId: access.tenantId, workspaceId: access.id });
    if (flag.errorCode) throw new HttpError(503, "MODULE_ROLLOUT_UNAVAILABLE", "Application availability cannot be confirmed. Try again.");
    const latestConfig = (await this.readConfiguration()).sources, current = readCurrent();
    if (this.accessRevision(current) !== captured || JSON.stringify(config) !== JSON.stringify(latestConfig)) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Workspace access changed. Refresh the current view.");
    const authorized = current.canAdmin || !!current.capabilities?.some(capability => capability.endsWith(".read"));
    const available = config.tenants[current.tenantId]?.available ?? config.available;
    const module: ProductModuleDecision<"sources"> = { id: "sources", available, authorized, rollout: flag.value,
      status: !authorized ? "denied" : !available ? "unavailable" : !flag.value ? "withdrawn" : "ready",
      revision: digest(JSON.stringify({ available, authorized, rollout: flag.value })) };
    const { actorId: _actor, canAdmin: _admin, canOperate: _operate, ...workspace } = current;
    const view: ProductModuleAdmission = { contractVersion: 1, workspace: { ...workspace, modules: [module] }, module, revision: digest(JSON.stringify({ workspace, module })) };
    return { access: current, view };
  }
  async admitSources(credential: CredentialAuthority, workspaceId: string): Promise<SourcesAdmission> {
    const decision = await this.sourcesDecision(() => this.currentCredential(credential, workspaceId));
    this.requireReady(decision.view.module);
    return { credential, ...decision };
  }
  async revalidateSources(admission: SourcesAdmission) {
    const latest = await this.admitSources(admission.credential, admission.access.id);
    if (latest.view.revision !== admission.view.revision) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Workspace access changed. Refresh the current view.");
    return latest;
  }
  admitSourceOriginals(credential: CredentialAuthority, workspaceId: string): SourceOriginalsAdmission {
    const access = this.currentCredential(credential, workspaceId);
    if (access.mode !== "connected") throw new HttpError(409, "CONNECTED_SOURCE_REQUIRED", "Select a connected workspace for external original requests.");
    return { credential, access, revision: this.accessRevision(access) };
  }
  revalidateSourceOriginals(admission: SourceOriginalsAdmission) {
    const latest = this.admitSourceOriginals(admission.credential, admission.access.id);
    if (latest.revision !== admission.revision) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Original recovery access changed. Refresh its current view.");
    return latest;
  }
  private namingProjection(access: WorkspaceAccess) {
    const canAdmin = this.tenancy.tenantAdmin(access.tenantId, access.actorId);
    const administrationStations: string[] = canAdmin ? JSON.parse(this.tenancy.workspace(access.id).stations) : [];
    return { canAdmin, canRegister: access.canOperate, administrationStations };
  }
  private async namingDecision(readCurrent: () => WorkspaceAccess) {
    const access = readCurrent(), namingAccess = this.namingProjection(access), captured = digest(JSON.stringify({ access, namingAccess }));
    const config = (await this.readConfiguration()).clientNaming;
    const flag = await this.flags.getBooleanDetails(CLIENT_NAMING_UI_FLAG, false, { targetingKey: access.actorId, tenantId: access.tenantId, workspaceId: access.id });
    if (flag.errorCode) throw new HttpError(503, "MODULE_ROLLOUT_UNAVAILABLE", "Application availability cannot be confirmed. Try again.");
    const latestConfig = (await this.readConfiguration()).clientNaming, current = readCurrent(), latestNaming = this.namingProjection(current);
    if (digest(JSON.stringify({ access: current, namingAccess: latestNaming })) !== captured || JSON.stringify(config) !== JSON.stringify(latestConfig)) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Naming access changed. Refresh the current view.");
    const available = config.tenants[current.tenantId]?.available ?? config.available, authorized = true;
    const module: ProductModuleDecision<"client-naming"> = { id: "client-naming", available, authorized, rollout: flag.value,
      status: !available ? "unavailable" : !flag.value ? "withdrawn" : "ready", revision: digest(JSON.stringify({ available, authorized, rollout: flag.value, namingAccess: latestNaming })) };
    const { actorId: _actor, canAdmin: _admin, canOperate: _operate, ...workspace } = current;
    const view: ProductModuleAdmission = { contractVersion: 1, workspace: { ...workspace, namingAccess: latestNaming, modules: [module] }, module, revision: digest(JSON.stringify({ workspace, namingAccess: latestNaming, module })) };
    return { access: current, view };
  }
  private async operatingDecision(readCurrent: () => WorkspaceAccess, moduleId: OperatingModuleId) {
    const access = readCurrent(), captured = this.accessRevision(access);
    const key = moduleId === "home" ? "home" : moduleId === "lab" ? "lab" : moduleId === "gate" ? "gate" : "passengerDesk";
    const config = (await this.readConfiguration())[key];
    const flag = await this.flags.getBooleanDetails(moduleId === "home" ? HOME_UI_FLAG : moduleId === "lab" ? LAB_UI_FLAG : moduleId === "gate" ? GATE_UI_FLAG : PASSENGER_UI_FLAG, false, { targetingKey: access.actorId, tenantId: access.tenantId, workspaceId: access.id });
    if (flag.errorCode) throw new HttpError(503, "MODULE_ROLLOUT_UNAVAILABLE", "Application availability cannot be confirmed. Try again.");
    const latestConfig = (await this.readConfiguration())[key], current = readCurrent();
    if (this.accessRevision(current) !== captured || JSON.stringify(config) !== JSON.stringify(latestConfig))
      throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Workspace access changed. Refresh the current view.");
    const authorized = (current.id === DEMO_WORKSPACE || FULL_RUN_READ_CAPABILITIES.every(capability => current.capabilities?.includes(capability)))
      && (moduleId !== "lab" || (current.role === "facilitator" || current.id === DEMO_WORKSPACE && current.role === "visitor-agent") && (current.mode === "demo" || current.mode === "training"));
    const available = config.tenants[current.tenantId]?.available ?? config.available;
    const module: ProductModuleDecision<OperatingModuleId> = { id: moduleId, available, authorized, rollout: flag.value,
      status: !authorized ? "denied" : !available ? "unavailable" : !flag.value ? "withdrawn" : "ready",
      revision: digest(JSON.stringify({ available, authorized, rollout: flag.value })) };
    const { actorId: _actor, canAdmin: _admin, canOperate: _operate, ...workspace } = current;
    const view: ProductModuleAdmission = { contractVersion: 1, workspace: { ...workspace, modules: [module] }, module,
      revision: digest(JSON.stringify({ workspace, module })) };
    return { access: current, view };
  }
  private requireReady(module: ProductModuleDecision) {
    if (!module.authorized) throw new HttpError(403, "MODULE_ACCESS_DENIED", "Your current access does not include this application.");
    if (!module.available) throw new HttpError(404, "MODULE_UNAVAILABLE", "This application is not available in this workspace.");
    if (!module.rollout) throw new HttpError(404, "MODULE_WITHDRAWN", "This application is not enabled in this workspace.");
  }
  async admitHome(credential: CredentialAuthority, workspaceId: string): Promise<HomeAdmission> {
    return this.admitOperating(credential, workspaceId, "home");
  }
  async admitLab(credential: CredentialAuthority, workspaceId: string): Promise<HomeAdmission> {
    return this.admitOperating(credential, workspaceId, "lab");
  }
  async admitOperating(credential: CredentialAuthority, workspaceId: string, moduleId?: OperatingModuleId): Promise<HomeAdmission> {
    const readCurrent = () => this.currentCredential(credential, workspaceId);
    let decision = await this.operatingDecision(readCurrent, moduleId ?? "home");
    if (!moduleId && decision.view.module.status !== "ready") decision = await this.operatingDecision(readCurrent, "passenger-desk");
    if (!moduleId && decision.view.module.status !== "ready") decision = await this.operatingDecision(readCurrent, "gate");
    this.requireReady(decision.view.module);
    return { credential, ...decision };
  }
  /** Durable tasks use current named account and workspace access, without a browser session. */
  async moduleForActor(actorId: string, workspaceId: string, moduleId: OperatingModuleId): Promise<ProductModuleAdmission> {
    const decision = await this.operatingDecision(() => {
      const account = this.identity.namedAccount(actorId);
      if (this.closed || !account?.enabled || workspaceId === DEMO_WORKSPACE) throw new HttpError(403, "AGENT_AUTHORITY_DENIED", "The delegating account or workspace is unavailable.");
      return this.tenancy.access(workspaceId, { actor_id: actorId, staff: 0 }, "read");
    }, moduleId);
    if (decision.view.module.status !== "ready") throw new HttpError(403, "AGENT_AUTHORITY_DENIED", "The native application is unavailable for this task.");
    return decision.view;
  }
  async revalidateHome(admission: HomeAdmission) {
    return this.revalidateOperating(admission);
  }
  async revalidateOperating(admission: HomeAdmission) {
    const moduleId = admission.view.module.id;
    if (moduleId !== "home" && moduleId !== "passenger-desk" && moduleId !== "lab" && moduleId !== "gate") throw new HttpError(403, "MODULE_ACCESS_DENIED", "This application does not supply an operating view.");
    const latest = await this.admitOperating(admission.credential, admission.access.id, moduleId);
    if (latest.view.revision !== admission.view.revision) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Workspace access changed. Refresh the current view.");
    return latest;
  }
  async admitNaming(credential: CredentialAuthority, workspaceId: string): Promise<HomeAdmission> {
    const decision = await this.namingDecision(() => this.currentCredential(credential, workspaceId));
    this.requireReady(decision.view.module);
    return { credential, ...decision };
  }
  async revalidateNaming(admission: HomeAdmission) {
    const latest = await this.admitNaming(admission.credential, admission.access.id);
    if (latest.view.revision !== admission.view.revision) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Naming access changed. Refresh the current view.");
    return latest;
  }
  async bootstrap(req: IncomingMessage): Promise<ProductBootstrap> {
    const principal = await this.identity.admit(req);
    const configurationBefore = await this.readConfiguration();
    const initial = this.tenancy.context(this.identity.assertCurrent(principal), false);
    const initialAdministration = this.currentNamedAdministration(principal);
    const workspaces: ProductWorkspace[] = [];
    // Each invocation receives its own actor/tenant/workspace context.
    for (const workspace of initial.workspaces) workspaces.push((await this.decisions(principal, workspace.id)).workspace);
    const administration = await this.administrationDecision(() => this.currentNamedAdministration(principal));
    const configurationAfter = await this.readConfiguration();
    const current = this.tenancy.context(this.identity.assertCurrent(principal), false);
    if (JSON.stringify(configurationBefore) !== JSON.stringify(configurationAfter)) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Application availability changed. Refresh the current view.");
    if (digest(JSON.stringify(initial)) !== digest(JSON.stringify(current))) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Workspace access changed. Refresh the current view.");
    if (digest(JSON.stringify(initialAdministration)) !== digest(JSON.stringify(this.currentNamedAdministration(principal)))) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Administration access changed. Refresh the current view.");
    const session = this.identity.view(principal);
    const globalModules = [administration.module];
    return { ...session, tenants: current.tenants, workspaces, globalModules, revision: digest(JSON.stringify({ actorId: principal.actorId, tenants: current.tenants, workspaces, globalModules })) };
  }
  /** This read never creates a session. Deliberate demo entry owns that existing boundary. */
  async demoBootstrap(credential: CredentialAuthority, session: { csrfToken: string; expiresAt: string }): Promise<DemoBootstrap> {
    if (credential.reference.realm !== "legacy") throw new HttpError(401, "SESSION_REQUIRED", "Open the explicit demo entry before continuing.");
    const configurationBefore = await this.readConfiguration();
    const initial = this.tenancy.context(credential.current()), initialAdministration = this.currentAdministration(credential), workspaces: ProductWorkspace[] = [];
    for (const workspace of initial.workspaces) workspaces.push((await this.workspaceDecisions(() => this.currentCredential(credential, workspace.id))).workspace);
    const administration = await this.administrationDecision(() => this.currentAdministration(credential));
    const configurationAfter = await this.readConfiguration(), current = this.tenancy.context(credential.current());
    if (JSON.stringify(configurationBefore) !== JSON.stringify(configurationAfter) || digest(JSON.stringify(initial)) !== digest(JSON.stringify(current))
      || digest(JSON.stringify(initialAdministration)) !== digest(JSON.stringify(this.currentAdministration(credential))))
      throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Demo access or availability changed. Refresh the current view.");
    const actor = credential.current(), globalModules = [administration.module];
    return { contractVersion: 1, realm: "demo", identity: { actorId: actor.actor_id, name: actor.staff ? "Staff lab" : "Visitor demo" }, staff: !!actor.staff,
      ...session, tenants: current.tenants, workspaces, globalModules, revision: digest(JSON.stringify({ realm: "demo", actorId: actor.actor_id, staff: actor.staff, tenants: current.tenants, workspaces, globalModules })) };
  }
  async demoModule(credential: CredentialAuthority, workspaceId: string, moduleId: string): Promise<ProductModuleAdmission> {
    if (credential.reference.realm !== "legacy") throw new HttpError(401, "SESSION_REQUIRED", "Open the explicit demo entry before continuing.");
    const { workspace } = await this.workspaceDecisions(() => this.currentCredential(credential, workspaceId));
    const module = workspace.modules.find(value => value.id === moduleId);
    if (!module) throw new HttpError(404, "MODULE_NOT_FOUND", "This application is unavailable.");
    this.requireReady(module);
    return { contractVersion: 1, workspace, module, revision: digest(JSON.stringify({ workspace, module })) };
  }
  async admitStation(credential: CredentialAuthority, workspaceId: string): Promise<HomeAdmission> {
    const { workspace, access } = await this.workspaceDecisions(() => this.currentCredential(credential, workspaceId));
    const module = workspace.modules.find(value => value.id === "station-board")!;
    this.requireReady(module);
    return { credential, access, view: { contractVersion: 1, workspace, module, revision: digest(JSON.stringify({ workspace, module })) } };
  }
  async module(req: IncomingMessage, workspaceId: string, moduleId: string): Promise<ProductModuleAdmission> {
    const principal = await this.identity.admit(req);
    const admitted = await this.admit(principal, workspaceId, moduleId);
    return admitted.view;
  }
  /** Shared admission for subsequent product read APIs. Revalidate after domain IO. */
  async admit(principal: ProductPrincipal, workspaceId: string, moduleId = "station-board") {
    this.current(principal, workspaceId);
    if (moduleId === "home" || moduleId === "passenger-desk" || moduleId === "lab" || moduleId === "gate" || moduleId === "sources" || moduleId === "client-naming" || moduleId === "customer-fields" || moduleId === "agent-work") {
      const {workspace,access}=await this.decisions(principal,workspaceId),module=workspace.modules.find(value=>value.id===moduleId)!;
      this.requireReady(module);
      return {principal,access,view:{contractVersion:1 as const,workspace,module,revision:digest(JSON.stringify({workspace,module}))}};
    }
    if (moduleId !== "station-board") throw new HttpError(404, "MODULE_NOT_FOUND", "This application is unavailable.");
    const { workspace, access } = await this.decisions(principal, workspaceId);
    const module = workspace.modules[0]!;
    if (!module.authorized) throw new HttpError(403, "MODULE_ACCESS_DENIED", "Your current access does not include this application.");
    if (!module.available) throw new HttpError(404, "MODULE_UNAVAILABLE", "This application is not available in this workspace.");
    if (!module.rollout) throw new HttpError(404, "MODULE_WITHDRAWN", "This application is not enabled in this workspace.");
    const view: ProductModuleAdmission = { contractVersion: 1, workspace, module, revision: digest(JSON.stringify({ workspace, module })) };
    return { principal, access, view };
  }
  async revalidate(admission: Awaited<ReturnType<ProductPlatform["admit"]>>) {
    const latest = await this.admit(admission.principal, admission.access.id, admission.view.module.id);
    if (latest.view.revision !== admission.view.revision) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Workspace access changed. Refresh the current view.");
    return latest;
  }
  private currentAdministration(credential: CredentialAuthority) {
    if (this.closed) throw new HttpError(503, "SERVICE_STOPPING", "The service is stopping.");
    return this.administrationEligibility(credential.current(), credential.reference.realm === "product");
  }
  private currentNamedAdministration(principal: ProductPrincipal) {
    if (this.closed) throw new HttpError(503, "SERVICE_STOPPING", "The service is stopping.");
    return this.administrationEligibility(this.identity.assertCurrent(principal));
  }
  private administrationEligibility(actor: TenantSession, named = true) {
    const context = this.tenancy.context(actor, !named), operator = named ? this.isOperator(actor.actor_id) : !!actor.staff;
    return { actorId: actor.actor_id, realm: named ? "product" : "legacy", context, operator,
      authorized: operator || context.tenants.some(tenant => tenant.role === "tenant-admin") || context.workspaces.some(workspace => workspace.role === "administrator") };
  }
  private async administrationDecision(readCurrent: () => ReturnType<ProductPlatform["currentAdministration"]>): Promise<ProductGlobalModuleAdmission> {
    const captured = readCurrent(), revision = digest(JSON.stringify(captured));
    const config = (await this.readConfiguration()).workspaceAdmin;
    const flag = await this.flags.getBooleanDetails(ADMINISTRATION_UI_FLAG, false, { targetingKey: captured.actorId, realm: captured.realm });
    if (flag.errorCode) throw new HttpError(503, "MODULE_ROLLOUT_UNAVAILABLE", "Application availability cannot be confirmed. Try again.");
    const latestConfig = (await this.readConfiguration()).workspaceAdmin, current = readCurrent();
    if (revision !== digest(JSON.stringify(current)) || JSON.stringify(config) !== JSON.stringify(latestConfig))
      throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Administration access changed. Refresh the current view.");
    const module: ProductModuleDecision<"workspace-admin"> = { id: "workspace-admin", available: config.available, authorized: current.authorized, rollout: flag.value,
      status: !current.authorized ? "denied" : !config.available ? "unavailable" : !flag.value ? "withdrawn" : "ready",
      revision: digest(JSON.stringify({ revision, available: config.available, authorized: current.authorized, rollout: flag.value })) };
    return { contractVersion: 1, scope: "global", module, revision: digest(JSON.stringify({ module, revision })) };
  }
  /** Global administrative entry has no default workspace and grants no role. */
  async admitAdministration(credential: CredentialAuthority): Promise<AdministrationAdmission> {
    const view = await this.administrationDecision(() => this.currentAdministration(credential));
    if (!view.module.authorized) throw new HttpError(403, "MODULE_ACCESS_DENIED", "Your current access does not include administration.");
    if (!view.module.available) throw new HttpError(404, "MODULE_UNAVAILABLE", "Administration is not available.");
    if (!view.module.rollout) throw new HttpError(404, "MODULE_WITHDRAWN", "Administration is not enabled.");
    return { credential, view };
  }
  async revalidateAdministration(admission: AdministrationAdmission) {
    const latest = await this.admitAdministration(admission.credential);
    if (latest.view.revision !== admission.view.revision) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Administration access changed. Refresh the current view.");
    return latest;
  }
  /** Durable agents use the delegator's current account authority, never a copied cookie. */
  async administrationForActor(actorId: string) {
    const view = await this.administrationDecision(() => {
      const account = this.identity.namedAccount(actorId);
      if (this.closed || !account?.enabled) throw new HttpError(403, "AGENT_AUTHORITY_DENIED", "The delegating account is unavailable.");
      return this.administrationEligibility({ actor_id: actorId, staff: 0 });
    });
    if (view.module.status !== "ready") throw new HttpError(403, "AGENT_AUTHORITY_DENIED", "Administration is unavailable for this task.");
    return view;
  }
  /** Recipient purpose only: no existing grant or administrative role is needed. */
  async admitInvitation(credential: CredentialAuthority): Promise<InvitationAdmission> {
    const view = await this.administrationDecision(() => {
      const current = this.currentAdministration(credential);
      return { ...current, operator: false, authorized: true };
    });
    if (!view.module.available) throw new HttpError(404, "MODULE_UNAVAILABLE", "Invitations are not available.");
    if (!view.module.rollout) throw new HttpError(404, "MODULE_WITHDRAWN", "Invitations are not enabled.");
    return { credential, view: { contractVersion: 1, purpose: "invitation-redemption", revision: view.revision } };
  }
  async revalidateInvitation(admission: InvitationAdmission) {
    const latest = await this.admitInvitation(admission.credential);
    if (latest.view.revision !== admission.view.revision) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Invitation access changed. Refresh the current view.");
    return latest;
  }
}
