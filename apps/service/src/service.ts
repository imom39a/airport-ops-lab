import { removeExpiredRuns } from "./run-retention.js";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { RuntimeTelemetry } from "./runtime-telemetry.js";
import { randomUUID } from "node:crypto";
import { serveUi } from "./static-ui.js";
import { resolve } from "node:path";
import {
  nativeOperatingCarrier, environmentSelectionSchema, syntheticEnvironmentsSchema, environmentHealthSchema,
  parseCommand,
  presetSchema,
  type CommandEnvelope,
  type CommandName,
  type OperationalState,
  type Receipt,
  type Role,
  associationInputSchema,
  agentAuthorityTargetSchema,
  agentInstallationCreateRequestSchema,
  agentInstallationUpdateRequestSchema,
  agentExecutionGrantRequestSchema,
  agentExecutionGrantRevokeRequestSchema,
  agentAuthorizationCreateRequestSchema,
  agentAuthorizationRenewRequestSchema,
  agentAuthorizationStopRequestSchema,
  agentTaskCreateSchema, agentTaskReviewSubmitSchema, agentTaskDecisionSubmitSchema, agentTaskInputSubmitSchema, agentTaskControlSchema,
  agentTaskScopeResolveSchema, agentTaskRequestFenceSchema,
  agentTaskExecuteSchema, agentOriginalPublicationSchema,
  administrationTaskCreateSchema, administrationTaskAnswerSchema, administrationTaskApproveSchema,
  administrationTaskExecuteSchema, administrationTaskStopSchema,
} from "@airline/contracts";
import { createFlightPreview, commitFlightPreview } from "@airline/domain";
import { Authority, type RunRecord, type RunMetadata } from "./authority.js";
import { acquireWriterLease } from "./writer-lease.js";
import { Store } from "./store.js";
import { ProductIdentity, productIdentityConfiguration, type ProductIdentityConfig } from "./product-identity.js";
import { AccountAdministration } from "./account-administration.js";
import { ProductPlatform, type ProductPlatformConfig, type OperatingModuleId } from "./product-platform.js";
import { CredentialAuthorities, type CredentialAuthority } from "./credential-authority.js";
import { DeploymentOperators } from "./deployment-operators.js";
import { AgentAuthorization, type AgentAuthorizationProfile } from "./agents/authorization.js";
import { AgentApplication } from "./agents/application.js";
import { gateDomain } from "./agents/domains/gate/index.js";
import type { AgentRuntimeDomain, AgentExecutorAdapter } from "./agents/runtime-types.js";
import { administrationProfile } from "./agents/administration-profile.js";
import { administrationDomain } from "./agents/administration-domain.js";
import { AdministrationAgent } from "./agents/administration-engine.js";
import { AdministrationModel, administrationModelConfiguration, type AdministrationModelConfig } from "./agents/administration-model.js";
import { PlatformApplication } from "./platform-application.js";
import { OperatingApplication } from "./operating-application.js";
import { labCommandNames, labRunRoute, labResourceRoute } from "./lab-policy.js";
import { Tenancy, DEMO_WORKSPACE } from "./tenancy.js";
import { ClientNamingRuntime, namingBrowserCookieName, namingBrowserCookie, namingAssociationCookie, type NamingContext } from "./client-naming.ts";
import { NamingApplication, type CapturedNamingContext } from "./naming-application.js";
import { RolledBackNamingError } from "./client-naming.js";
import type { DeploymentConfig } from "./deployment-config.js";
import {
  seedTraining,
  importedChange,
  trainingComparison,
  type TrainingImport,
} from "./training.js";
import { trainingApplyInputSchema } from "../../../packages/contracts/src/platform.js";
import {
  IntegrationRuntime,
  type IntegrationProfile,
  type IntegrationContext,
  type SourceCredentialScope,
} from "./integrations/runtime.js";
import { operationalHistory } from "./history.js";
import { OperationalAttribution } from "./operational-attribution.js";
import { operationClientAttributionSchema, type ClientAttribution } from "../../../packages/contracts/src/operational-attribution.js";
import { CustomerSchemaRuntime, type SchemaContext, type ProviderAttribute } from "./customer-schema.js";
import { SchemaApplication } from "./schema-application.js";
import { StationBoardReader, stationFlightDetail, stationReadContext, type StationReadSource } from "./station-board.js";
import { stationSource } from "./station-source.js";
import { SyntheticEnvironments } from "./synthetic-environments.js";
import { EnvironmentRestore } from "./environment-restore.js";
import { StationRuns } from "./station-runs.js";
import { workspaceReadContext } from "./workspace-read-context.js";
import { syntheticSource } from "./synthetic-source.js";
import { ScannerRuntime } from "./scanner.js";
import { scannerPhaseBarrier } from "./scanner-phase.js";
import { scannerFixtureSetup } from "./scanner-fixtures.js";
import { fieldMappingSchema, staffTargetListSchema, customerSnapshotRequestSchema, partyApprovalRequestSchema, partyApprovalSchema, CUSTOMER_SCHEMA_LIMITS, type FieldDefinition, type FieldMapping, type CanonicalRecord, type FieldValue } from "../../../packages/contracts/src/customer-schema.js";
import { partyOriginalResultSchema, partyActionContextSchema } from "../../../packages/contracts/src/party-original.js";
import {
  canonical,
  digest,
  HttpError,
  opaque,
  verifyStaffPassword,
} from "./auth.js";
interface Session {
  actor_id: string;
  csrf: string;
  staff: number;
  expires: number;
  token_hash: string;
}
export interface ServiceConfig {
  databasePath?: string;
  port?: number;
  origin?: string;
  staffPasswordHash?: string;
  staticDir?: string;
  platformStaticDir?: string;
  now?: () => number;
  schedulerIntervalMs?: number;
  secureCookies?: boolean;
  log?: (entry: Record<string, unknown>) => void;
  runtimeTelemetry?: RuntimeTelemetry;
  integrationProfiles?: IntegrationProfile[];
  deployment?: DeploymentConfig;
  /** RNG boundary for controlled service tests. Never configured by an HTTP request. */
  clientCodeCandidate?: () => string;
  productIdentity?: ProductIdentityConfig;
  productPlatform?: ProductPlatformConfig;
  /** Compiled profiles supplied only by trusted service assembly. Never an HTTP input. */
  agentAuthorization?: { profiles?: readonly AgentAuthorizationProfile[] };
  /** Explicit synthetic execution assembly. HTTP callers cannot select a runner. */
  agentRuntime?: { domains?: readonly AgentRuntimeDomain[]; executor?: AgentExecutorAdapter; gateBeforeEffect?: (toolId: string, taskId: string) => Promise<void> };
  /** Server-owned model connection. Never submitted through an application API. */
  administrationAgentModel?: AdministrationModelConfig;
  /** Historical direct-write regression fixture. Production assembly never enables this. */
  legacyAdministrationTestMode?: boolean;
}
const json = (res: ServerResponse, status: number, value: unknown) => {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(value));
};
const blankChanges = () => ({ updates: [], tombstones: [] });
async function body(req: IncomingMessage, limit = 128000): Promise<any> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes <= limit) chunks.push(buffer);
  }
  // Drain an oversized upload without retaining it so the client can read the typed error.
  if (bytes > limit) throw new HttpError(413, "BODY_TOO_LARGE", "The request is too large.");
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new HttpError(400, "INVALID_JSON", "Send a valid JSON request.");
  }
}
function agentInput<T extends { requestId: string }>(req: IncomingMessage, schema: {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, "AGENT_INPUT_INVALID", "Send a valid agent authorization request.");
  const key = req.headers["idempotency-key"];
  if (key !== undefined && key !== parsed.data.requestId)
    throw new HttpError(400, "AGENT_INPUT_INVALID", "Idempotency-Key must match the original requestId.");
  return parsed.data;
}
async function agentBody(req: IncomingMessage): Promise<unknown> {
  try { return await body(req, 32_768); }
  catch (error) {
    if (error instanceof HttpError && error.code === "INVALID_JSON")
      throw new HttpError(400, "AGENT_INPUT_INVALID", "Send a valid JSON agent authorization request.");
    throw error;
  }
}
function agentPathId(value: string) {
  let decoded: string;
  try { decoded = decodeURIComponent(value); }
  catch { throw new HttpError(400, "AGENT_INPUT_INVALID", "Send a valid agent resource identity."); }
  if (!decoded || decoded.length > 160) throw new HttpError(400, "AGENT_INPUT_INVALID", "Send a bounded agent resource identity.");
  return decoded;
}
function agentTarget(url: URL) {
  const values = url.searchParams.getAll("target");
  if (values.length !== 1 || Array.from(url.searchParams.keys()).some(key => key !== "target") || values[0]!.length > 2_048)
    throw new HttpError(400, "AGENT_INPUT_INVALID", "Select one exact agent authority target.");
  const raw = values[0]!;
  let value: unknown;
  try {
    if (raw.trim().startsWith("{")) value = JSON.parse(raw);
    else {
      if (!/^[A-Za-z0-9_-]+$/.test(raw)) throw new Error("Invalid target encoding.");
      const bytes = Buffer.from(raw, "base64url");
      if (bytes.toString("base64url") !== raw) throw new Error("Invalid target encoding.");
      value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    }
  } catch { throw new HttpError(400, "AGENT_INPUT_INVALID", "Send a valid agent authority target."); }
  const parsed = agentAuthorityTargetSchema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, "AGENT_INPUT_INVALID", "Send an exact agent authority target.");
  return parsed.data;
}
async function callbackBody(req: IncomingMessage): Promise<Buffer> {
  const limit = 65536;
  if (req.headers["content-encoding"] && req.headers["content-encoding"] !== "identity")
    throw new HttpError(415, "CALLBACK_ENCODING_UNSUPPORTED", "Send an uncompressed signed callback.");
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += value.byteLength;
    if (bytes > limit) {
      req.resume();
      throw new HttpError(413, "BODY_TOO_LARGE", "The callback exceeds its admission bound.");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, bytes);
}
export async function createService(config: ServiceConfig = {}) {
  const now = config.now ?? Date.now,
    origin = config.origin ?? process.env.OPS_ORIGIN ?? "http://localhost:4317";
  const databasePath =
    config.databasePath ??
    process.env.OPS_DATABASE_PATH ??
    resolve("data/airline-ops.sqlite");
  const releaseLease = acquireWriterLease(databasePath);
  let store: Store;
  try {
    store = new Store(databasePath);
  } catch (error) {
    releaseLease();
    throw error;
  }
  const sqliteVersion = store.get("SELECT sqlite_version() AS version")!
    .version as string;
  const [major, minor, patch] = sqliteVersion.split(".").map(Number);
  if (
    major! < 3 ||
    (major === 3 && (minor! < 51 || (minor === 51 && patch! < 3)))
  ) {
    store.close();
    releaseLease();
    throw new Error(
      `SQLite ${sqliteVersion} does not include the required WAL fixes.`,
    );
  }
  let tenancy: Tenancy;
  let integrations: IntegrationRuntime;
  let customerSchemas: CustomerSchemaRuntime;
  let clientNaming: ClientNamingRuntime;
  let stationBoards: StationBoardReader;
  let stationRuns: StationRuns;
  let syntheticEnvironments: SyntheticEnvironments;
  let productIdentity: ProductIdentity | undefined;
  let productPlatform: ProductPlatform | undefined;
  let deploymentOperators: DeploymentOperators;
  let agentAuthorization: AgentAuthorization;
  const syntheticReads = new WeakMap<IntegrationContext, string>();
  const scannerFixture = scannerFixtureSetup();
  if (config.runtimeTelemetry) store.diagnostic = source => config.runtimeTelemetry!.emit("commit-notification-failed", {source});
  const authority = new Authority(store, now, config.log, {captureCommittedClock: Boolean(config.runtimeTelemetry)});
  const operationalAttribution = new OperationalAttribution(store);
  try {
    const identityConfig = config.productIdentity ?? productIdentityConfiguration();
    productIdentity = identityConfig ? await ProductIdentity.create(store, identityConfig, origin, now, !!config.secureCookies) : undefined;
    tenancy = new Tenancy(store, now, config.deployment, actorId => productIdentity?.actorExists(actorId) ?? false);
    deploymentOperators = new DeploymentOperators(store, now, actorId => productIdentity?.actorExists(actorId) ?? false);
    productPlatform = await ProductPlatform.create(productIdentity, tenancy, config.productPlatform ?? { configurationPath: process.env.OPS_PRODUCT_PLATFORM_CONFIG_PATH }, actorId => deploymentOperators.has(actorId));
    clientNaming = new ClientNamingRuntime(store, config.clientCodeCandidate);
    authority.backfillFixtureSeeds();
    authority.backfillNativeCarriers();
    authority.archives.backfillAcceptedOrigins(authority);
    syntheticEnvironments = new SyntheticEnvironments(store, tenancy, now);
    syntheticEnvironments.attachAuthority(authority);
    await authority.recover();
    syntheticEnvironments.initialiseOperations(authority);
    integrations = new IntegrationRuntime(store, {
      profiles: config.integrationProfiles,
      now,
      restoreSourceContext,
      restorePartyContext,
    });
    stationBoards = new StationBoardReader(store, now);
    stationRuns = new StationRuns(store, tenancy, now, syntheticEnvironments);
    customerSchemas = new CustomerSchemaRuntime(store, {
      now,
      sourceProjection: (ctx) => {
        const runId = syntheticReads.get(ctx);
        return runId ? syntheticSource(authority.snapshot(runId), ctx) : integrations.snapshot(ctx);
      },
      retainedSourceProjection: (ctx, entity) => {
        const runId = syntheticReads.get(ctx);
        if (!runId) return undefined;
        const state = authority.archives.resolveTyped(runId, entity);
        return state ? syntheticSource({ ...authority.snapshot(runId), state }, ctx) : undefined;
      },
      staffTargets: (ctx, ids) => approvedStaffTargets(ctx, ids),
      providerAttribute: (ctx, record, mapping, definition) => mappedProviderAttribute(ctx, record, mapping, definition),
      connectionInstallation: (ctx, connectionId) => integrations.connectionInstallation(ctx.readContext, connectionId),
      actions: (ctx, record) => !ctx.synthetic && record.kind === "passengerLeg"
        ? integrations.partyReadiness(ctx.readContext, record.id)
        : [],
    });
    integrations.setPartySchemaRevision((ctx, accountNamespace) => {
      const namespace = accountNamespace ?? integrations.snapshot(ctx).records[0]?.provenance.namespace ?? `workspace:${ctx.workspaceId}`;
      const environment = integrations.installation(ctx, namespace)?.environment ?? "controlled";
      return customerSchemas.activeRevision({ readContext: ctx, installation: { id: `${ctx.tenantId}:${environment}:${namespace}`, environment, namespace }, canAdmin: ctx.canAdmin, authorize: () => ctx.authorize() });
    });
  } catch (error) {
    await productPlatform?.close();
    store.close();
    releaseLease();
    throw error;
  }
  let closing = false;
  const agentStreams = new Set<() => void>();
  const credentials = new CredentialAuthorities(store, productIdentity, origin, now);
  const accountAdministration = productIdentity ? new AccountAdministration(productIdentity, tenancy, deploymentOperators) : undefined;
  function restoreSourceContext(saved: SourceCredentialScope): IntegrationContext {
    const credential = credentials.restore(saved.credential);
    const access = tenancy.access(saved.workspaceId, credential.current(), "read");
    const authorization = { airlines: access.airlines, stations: access.stations, capabilities: access.capabilities, visibilityVersion: access.visibilityVersion, canAdmin: access.canAdmin, canOperate: access.canOperate && access.mode === "connected" };
    if (access.tenantId !== saved.tenantId || access.actorId !== saved.actorId || canonical(authorization) !== canonical(saved.authorization)) throw new HttpError(409, "VIEW_SCOPE_CHANGED", "The original captured source authority is no longer current.");
    return { ...workspaceReadContext(access, () => tenancy.access(saved.workspaceId, credential.current(), "read")), credential };
  }
  function restorePartyContext(saved: SourceCredentialScope): IntegrationContext {
    const context = restoreSourceContext(saved);
    if (saved.credential.realm === "legacy") return context;
    return { ...context, revalidate: async () => {
      if (!productPlatform) throw new HttpError(503, "PRODUCT_IDENTITY_DISABLED", "Named passenger dispatch is unavailable.");
      const admission = await productPlatform.admitFields(context.credential!, saved.workspaceId);
      await productPlatform.revalidateFields(admission); context.authorize();
    } };
  }
  const platformApplication = new PlatformApplication(tenancy, deploymentOperators, workspaceId => integrations.getSourceContext(workspaceId).generation);
  const operatingApplication = new OperatingApplication(store, authority, tenancy, integrations, now, operationalAttribution, syntheticEnvironments, scannerFixture.enabled ? state => scannerFixture.prepare(state) : undefined);
  let agentApplication: AgentApplication | undefined;
  let administrationAgent: AdministrationAgent | undefined;
  try {
  const gateRuntimeEnabled = !!config.agentRuntime || process.env.OPS_AGENT_RUNTIME_MODE === "scripted";
  const runtimeDomains = [...(config.agentRuntime?.domains ?? [])];
  if (productIdentity && productPlatform && !runtimeDomains.some(domain => domain.profile.descriptor.profileId === "administration.v1"))
    runtimeDomains.push(administrationDomain({ store, identity: productIdentity, tenancy, operators: deploymentOperators, platform: productPlatform, now, environments: syntheticEnvironments, authority }));
  if (gateRuntimeEnabled && !runtimeDomains.some(domain => domain.profile.descriptor.profileId === "gate-operations.v1")) runtimeDomains.push(gateDomain({
    store, identity: productIdentity, authority, operatingApplication, customerSchemas, now,
    revalidate: async (actorId, workspaceId) => (await productPlatform!.moduleForActor(actorId, workspaceId, "gate")).revision,
    schemaContext: (actorId, scope) => {
      const admitted = operatingApplication.delegatedAccess(actorId, scope.workspaceId, scope.synthetic.runId);
      const context = workspaceReadContext(admitted.access, () => operatingApplication.delegatedAccess(actorId, scope.workspaceId, scope.synthetic.runId).access);
      syntheticReads.set(context, scope.synthetic.runId);
      return { readContext: context, installation: { id: scope.installation.id, environment: scope.installation.environment, namespace: scope.installation.namespace },
        canAdmin: admitted.access.canAdmin, synthetic: { runId: scope.synthetic.runId, resetGeneration: scope.synthetic.resetGeneration }, authorize: () => context.authorize(), assertEffect: () => authority.assertEffect(scope.synthetic.runId) };
    }, ...(config.agentRuntime?.gateBeforeEffect ? { beforeEffect: config.agentRuntime.gateBeforeEffect } : {}),
  }));
  const profiles = [...(config.agentAuthorization?.profiles ?? [])];
  for (const domain of runtimeDomains) if (!profiles.some(profile => profile.descriptor.profileId === domain.profile.descriptor.profileId)) profiles.push(domain.profile);
  if (!profiles.some(profile => profile.descriptor.profileId === "administration.v1")) profiles.push(administrationProfile(store, productIdentity, tenancy, deploymentOperators));
  agentAuthorization = new AgentAuthorization(store, productIdentity, tenancy, deploymentOperators, now, profiles);
  agentApplication = runtimeDomains.length ? new AgentApplication(store, agentAuthorization, runtimeDomains, now, config.agentRuntime?.executor) : undefined;
  administrationAgent = productIdentity && productPlatform ? new AdministrationAgent(store, productIdentity, tenancy, deploymentOperators, agentAuthorization,
    productPlatform, new AdministrationModel(config.administrationAgentModel ?? administrationModelConfiguration()), now, agentApplication) : undefined;
  } catch (error) {
    await agentApplication?.close(); customerSchemas.close(); await integrations.close(); await productPlatform?.close(); store.close(); releaseLease(); throw error;
  }
  const namingApplication = new NamingApplication(tenancy, clientNaming);
  const schemaApplication = new SchemaApplication(tenancy, integrations, customerSchemas, (credential, workspaceId, runId, context) => {
    const current = () => {
      const actor = credential.current();
      const access = credential.reference.realm === "product" ? tenancy.runMovementAccess(runId, actor) : tenancy.runAccess(runId, actor);
      if (access.id !== workspaceId || authority.metadata(runId).status !== "active") throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "The run or its access changed. Refresh the current schema context.");
      return operatingApplication.membership(credential, runId, credential.reference.realm === "product");
    };
    const role = current();
    syntheticReads.set(context, runId);
    return () => {
      if (current() !== role) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "The run or its access changed. Refresh the current schema context.");
      return true;
    };
  }, runId => authority.assertEffect(runId));
  const schedulerFailures = new Set<string>();
  const environmentRestore = new EnvironmentRestore(store,syntheticEnvironments,authority,tenancy,deploymentOperators,now,runId=>schedulerFailures.add(runId));
  const streams = new Map<
    string,
    Set<{
      res: ServerResponse;
      actorId: string;
      credential: CredentialAuthority;
      revalidate: () => Promise<unknown>;
      draining?: boolean;
      workstationId?: string;
      workspaceVersion?: number;
      cursor: number;
      noticeHead?: number;
      noticeDelay?: number;
      timer: ReturnType<typeof setInterval>;
    }>
  >();
  function session(req: IncomingMessage): Session | undefined {
    const token = req.headers.cookie
      ?.split(";")
      .map((x) => x.trim())
      .find((x) => x.startsWith("ops_session="))
      ?.slice(12);
    if (!token) return;
    const s = store.get<Session>(
      "SELECT * FROM sessions WHERE token_hash=?",
      digest(token),
    );
    return s && s.expires > now() ? s : undefined;
  }
  function membership(runId: string, s: Session, movementsOnly = false): Role {
    return operatingApplication.membership(credentials.legacy(s), runId, movementsOnly);
  }
  function auth(req: IncomingMessage): Session {
    const s = session(req);
    if (!s)
      throw new HttpError(
        401,
        "SESSION_REQUIRED",
        "Open a session before continuing.",
      );
    return s;
  }
  function mutate(req: IncomingMessage, s: Session) {
    if (req.headers.origin !== origin)
      throw new HttpError(
        403,
        "ORIGIN_REJECTED",
        "This request did not come from the configured workstation origin.",
      );
    if (req.headers["x-csrf-token"] !== s.csrf)
      throw new HttpError(
        403,
        "CSRF_REJECTED",
        "Refresh the session before continuing.",
      );
  }
  function platformContext(s: Session) {
    return platformApplication.context(credentials.legacy(s));
  }
  function currentNamingContext(credential: CredentialAuthority, workspaceId: string): NamingContext {
    return namingApplication.context(credential, workspaceId);
  }
  function namingContext(s: Session, workspaceId: string): NamingContext { return currentNamingContext(credentials.legacy(s), workspaceId); }
  function integrationContext(
    s: Session,
    workspaceId: string,
    administrative = false,
  ): IntegrationContext {
    const action = administrative ? "admin" : "read";
    const access = tenancy.access(workspaceId, s, action);
    return { ...workspaceReadContext(access, () => {
        const live = store.get<Session>(
          "SELECT * FROM sessions WHERE token_hash=?",
          s.token_hash,
        );
        if (!live || live.expires <= now())
          throw new HttpError(
            401,
            "SESSION_REQUIRED",
            "Your session expired. Open a new session.",
          );
        return tenancy.access(workspaceId, live, action);
    }), credential: credentials.legacy(s) };
  }
  function stationServicing(runId: string, credential: CredentialAuthority): StationReadSource["servicing"] {
    if(!authority.effectsAllowed(runId))return {gate:false,lobby:false};
    try {
      const role = operatingApplication.membership(credential, runId), access = tenancy.runAccess(runId, credential.current(), true);
      const permits = (capability: string) => !access.capabilities || access.capabilities.includes("*") || access.capabilities.includes(capability);
      const canService = role !== "observer" && access.canOperate && permits("passenger.read") && permits("reservation.read") && permits("flight.read");
      return { gate: canService && permits("boarding.read") && permits("boarding.board"), lobby: canService && permits("acceptance.read") && permits("acceptance.checkIn") };
    } catch (error) { if (!(error instanceof HttpError) || error.status !== 403) throw error; return { gate: false, lobby: false }; }
  }
  function stationRead(route: string, ctx: IntegrationContext, source: StationReadSource, url: URL) {
    if (route.startsWith("station-board/flights/")) return stationFlightDetail(ctx, source, {
      station: url.searchParams.get("station") ?? "", recordId: decodeURIComponent(route.slice("station-board/flights/".length)),
      namespace: url.searchParams.get("namespace") ?? "", contextId: url.searchParams.get("contextId") ?? "",
    });
    const input: Record<string, unknown> = Object.fromEntries([...url.searchParams].filter(([key]) => key !== "runId"));
    for (const key of ["limit", "hours", "contractVersion"]) if (key in input) input[key] = Number(input[key]);
    return route === "station-board/context" ? stationReadContext(ctx, source, input) : stationBoards.read(ctx, source, input);
  }
  function schemaContext(s: Session, workspaceId: string, url?: URL): SchemaContext {
    return schemaApplication.context(credentials.legacy(s), workspaceId, url);
  }
  function approvedStaffTargets(ctx: SchemaContext, ids?: string[]) {
    customerSchemas.requirePermission(ctx, "staff.reference.read");
    const scope = customerSchemas.permissionScope(ctx, "staff.reference.read");
    const intersect = (left: string[], right: string[]) => left.includes("*") ? right : right.includes("*") ? left : left.filter((value) => right.includes(value));
    const airlines = intersect(ctx.readContext.airlines, scope.airlines), stations = intersect(ctx.readContext.stations, scope.stations);
    if (!airlines.length || !stations.length || ids?.length === 0) return [];
    if (ids && ids.length > 100) throw new HttpError(422, "LIMIT_EXCEEDED", "Resolve no more than one hundred approved staff identities.");
    const targets = store.all<{ actor_id: string }>(`
      SELECT m.actor_id FROM tenant_memberships m JOIN workspace_grants g ON g.actor_id=m.actor_id AND g.workspace_id=?
      WHERE m.tenant_id=? AND m.revoked=0 AND g.revoked=0
      AND EXISTS (SELECT 1 FROM json_each(g.airlines) target, json_each(?) allowed WHERE target.value='*' OR allowed.value='*' OR target.value=allowed.value)
      AND EXISTS (SELECT 1 FROM json_each(g.stations) target, json_each(?) allowed WHERE target.value='*' OR allowed.value='*' OR target.value=allowed.value)
      ${ids ? `AND m.actor_id IN (${ids.map(() => "?").join(",")})` : ""}
      ORDER BY m.actor_id LIMIT 100`, ctx.readContext.workspaceId, ctx.readContext.tenantId, JSON.stringify(airlines), JSON.stringify(stations), ...(ids ?? []));
    return targets.map((member) => ({ id: member.actor_id, tenantId: ctx.readContext.tenantId, namespace: "tenant-staff", label: member.actor_id, available: true }));
  }
  function mappedProviderAttribute(ctx: SchemaContext, record: CanonicalRecord, input: FieldMapping, definition: FieldDefinition): ProviderAttribute {
    const mapping = fieldMappingSchema.parse(input);
    const attributed = (value: FieldValue): ProviderAttribute => ({ value, provenance: record.provenance });
    if (mapping.selector.length !== 1) return attributed({ state: "unavailable", reason: "unsupported" });
    const raw = integrations.providerAttribute(ctx.readContext, record.id, mapping.selector[0]!);
    if (raw.state !== "known") return attributed({ state: "unavailable", reason: "not-provided" });
    if (raw.value === null) return { value: { state: "null" }, provenance: record.provenance };
    let value: unknown = raw.value;
    if (mapping.conversion === "string") value = String(value);
    if (mapping.conversion === "boolean") {
      if (value === "true" || value === 1) value = true;
      else if (value === "false" || value === 0) value = false;
      else if (typeof value !== "boolean") return attributed({ state: "quarantined", code: "MAPPING_VALUE_INVALID" });
    }
    if (mapping.conversion === "integer") {
      if (typeof value === "string" && /^-?(0|[1-9][0-9]*)$/.test(value)) value = Number(value);
      if (!Number.isSafeInteger(value)) return attributed({ state: "quarantined", code: "MAPPING_VALUE_INVALID" });
    }
    if (mapping.conversion === "decimal" && typeof value !== "string") return attributed({ state: "quarantined", code: "MAPPING_PRECISION_UNAVAILABLE" });
    if (mapping.conversion === "enum") {
      value = mapping.enumMap?.[String(value)];
      if (value === undefined) return attributed({ state: "quarantined", code: "MAPPING_CODE_UNREGISTERED" });
    }
    const type = definition.type.kind;
    if (type === "reference") return attributed({ state: "quarantined", code: "MAPPING_REFERENCE_UNSUPPORTED" });
    const datum = { type, value, ...(type === "measurement" && definition.type.kind === "measurement" ? { unit: definition.type.unit } : {}) };
    return { value: { state: "known", value: datum } as FieldValue, provenance: record.provenance };
  }
  function createScopedRun(
    preset: Parameters<Authority["create"]>[0], kind: "visitor" | "staff", s: Session, workspaceId: string, imported?: Omit<TrainingImport, "syntheticFlightId">,
  ) {
    return operatingApplication.createScoped(preset, kind, credentials.legacy(s), workspaceId, imported);
  }
  function runContext(runId: string, s: Session) { return operatingApplication.context(credentials.legacy(s), runId); }
  function sessionView(s: Session) {
    return {
      expectedOrigin: origin,
      actorId: s.actor_id,
      csrfToken: s.csrf,
      staff: !!s.staff,
      platform: platformContext(s),
      memberships: store
        .all(
          "SELECT run_id AS runId,role FROM memberships WHERE actor_id=? AND revoked=0",
          s.actor_id,
        )
        .flatMap((m) => {
          try {
            return [{ ...m, role: membership(m.runId, s) }];
          } catch {
            return [];
          }
        }),
      workstations: store
        .all(
          "SELECT id AS workstationId,run_id AS runId,mode,reader_id AS readerId FROM workstations WHERE actor_id=?",
          s.actor_id,
        )
        .filter((w) => {
          try {
            tenancy.runAccess(w.runId, s);
            return true;
          } catch {
            return false;
          }
        }),
    };
  }
  function currentAccess(s: Session, runId: string, active = false): Role { return operatingApplication.currentAccess(credentials.legacy(s), runId, active); }
  function activity(id: string) {
    if(!authority.effectsAllowed(id))return;
    store.run(
      "UPDATE runs SET activity=? WHERE id=? AND status=?",
      now(),
      id,
      "active",
    );
  }
  async function drain(
    runId: string,
    client: {
      res: ServerResponse;
      actorId: string;
      credential: CredentialAuthority;
      revalidate: () => Promise<unknown>;
      draining?: boolean;
      workstationId?: string;
      workspaceVersion?: number;
      cursor: number;
      noticeHead?: number;
      noticeDelay?: number;
    },
  ) {
    if(client.draining || client.res.destroyed || client.res.writableEnded) return;
    client.draining=true;
    try {
      await client.revalidate();
      if(client.res.destroyed||client.res.writableEnded)return;
      operatingApplication.membership(client.credential,runId);
      const access=tenancy.runAccess(runId,client.credential.current());
      if(client.workspaceVersion!==undefined&&access.visibilityVersion!==client.workspaceVersion){client.res.end();return;}
      const run=authority.metadata(runId);
    store.run(
      "DELETE FROM journal WHERE run_id=? AND created<?",
      runId,
      now() - 86400000,
    );
    const floor =
      store.get(
        "SELECT min(sequence) AS floor FROM journal WHERE run_id=?",
        runId,
      )?.floor ?? run.sequence + 1;
    if (client.cursor > run.sequence || client.cursor < floor - 1) {
      client.res.write(
        `event: resync.required\ndata: ${JSON.stringify({ runId, floor, current: run.sequence })}\n\n`,
      );
      client.res.end();
      return;
    }
    const delay = client.workstationId
      ? (store.get(
          "SELECT fault_delay FROM workstations WHERE id=?",
          client.workstationId,
        )?.fault_delay ?? 0)
      : 0;
    if (client.noticeHead !== run.sequence || client.noticeDelay !== delay) {
      client.res.write(
        `event: delivery.status\ndata: ${JSON.stringify({ schemaVersion: 1, runId, headSequence: run.sequence, delayMs: delay })}\n\n`,
      );
      client.noticeHead = run.sequence;
      client.noticeDelay = delay;
    }
    const rows = store.all("SELECT * FROM journal WHERE run_id=? AND sequence>? AND created<=? ORDER BY sequence", runId, client.cursor, now() - delay);
    try {
      const historicalFlights = new Map<string, OperationalState["flights"][number]>();
      for (const row of rows) for (const flight of authority.archives.replayFlights(runId, JSON.parse(row.event).changes)) historicalFlights.set(flight.id, flight);
      tenancy.assertRunStateScope(access, { flights: [...historicalFlights.values()] });
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 403) throw error;
      client.res.write(`event: resync.required\ndata: ${JSON.stringify({ runId, floor: run.sequence + 1, current: run.sequence })}\n\n`);
      client.res.end();
      return;
    }
    for (const row of rows) {
      client.res.write(
        `id: ${runId}:${row.sequence}\nevent: transaction\ndata: ${row.event}\n\n`,
      );
      client.cursor = row.sequence;
      if (JSON.parse(row.event).type === "run.replaced") {
        client.res.end();
        break;
      }
    }
    } catch { client.res.end(); } finally { client.draining=false; }
  }
  authority.onCommit = (runId) => {
    store.afterCommit(() => {
      scanner.onRunCommit(runId);
      queueMicrotask(() => {
        for (const c of streams.get(runId) ?? []) drain(runId, c);
      });
    });
  };
  function captureNaming(req: IncomingMessage, workspaceId: string, realm: "legacy" | "product" = "legacy"): CapturedNamingContext {
    return namingApplication.capture(req, workspaceId, realm);
  }
  function admitCurrentNaming(credential: CredentialAuthority, workspaceId: string, captured: CapturedNamingContext): ClientAttribution | null {
    return namingApplication.admit(credential, workspaceId, captured);
  }
  function admitNaming(s: Session, workspaceId: string, captured: CapturedNamingContext) { return admitCurrentNaming(credentials.legacy(s), workspaceId, captured); }
  function namingInput(req: IncomingMessage, s: Session, workspaceId: string) {
    const captured = captureNaming(req, workspaceId);
    return () => admitNaming(s, workspaceId, captured);
  }
  function namedIntegrationContext(req: IncomingMessage, s: Session, workspaceId: string, administrative = false): IntegrationContext {
    const ctx = integrationContext(s, workspaceId, administrative), naming = namingInput(req, s, workspaceId);
    return { ...ctx, credential: credentials.legacy(s), admitClient: (operationId, destinations) => {
      const clientAttribution = naming();
      if (clientAttribution) operationalAttribution.save("connected", ctx.tenantId, { contractVersion: 1, operationId,
        tenantId: ctx.tenantId, workspaceId: ctx.workspaceId, actorId: ctx.actorId, clientAttribution, destinations });
    } };
  }
  async function command(runId: string, s: Session, _role: Role, e: CommandEnvelope, naming: () => ClientAttribution | null = () => null) {
    return operatingApplication.command(runId, credentials.legacy(s), e, naming);
  }
  const scanner = new ScannerRuntime(store, {
    now,
    snapshot: (runId) => authority.snapshot(runId),
    withCommitDecisions: (runId, use) => authority.withScannerCommitDecisions(runId, use),
    authorizeFlight: (runId, credential, flightLegId) => {
      operatingApplication.currentAccess(credential, runId);
      const snapshot = authority.snapshot(runId),
        historical = authority.archives.historyFlight(runId, flightLegId),
        flight = historical?.flight ?? snapshot.state.flights.find(f => f.id === flightLegId);
      if (!flight) throw new HttpError(404, "FLIGHT_NOT_FOUND", "This exact receiving or issued flight is unavailable.");
      tenancy.assertRunStateScope(tenancy.runAccess(runId, credential.current()), {
        flights: [flight]
      });
    },
    retainedSnapshot: (runId, credential, flightLegId) => {
      operatingApplication.currentAccess(credential, runId);
      const snapshot = authority.snapshot(runId), state = authority.archives.resolve(runId, "flights", flightLegId, false);
      if (!state) return snapshot;
      tenancy.assertRunStateScope(tenancy.runAccess(runId, credential.current()), state);
      return { ...snapshot, state };
    },
    execute: (runId, credential, envelope, clientAttribution, revalidate) => operatingApplication.command(runId, credential, envelope, () => clientAttribution, revalidate),
    admitClient: (runId, credential, captured) => admitCurrentNaming(credential, tenancy.runAccess(runId, credential.current(), true).id, captured),
    restore: (reference) => credentials.restore(reference),
    admit: async (runId, credential) => {
      const captured = operatingApplication.scopeStamp(credential, runId), access = tenancy.runAccess(runId, credential.current());
      const currentScope = () => {
        if (operatingApplication.scopeStamp(credential, runId) !== captured) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Reader access changed. Refresh the exact current Gate context.");
      };
      if (credential.reference.realm === "legacy") return async () => { currentScope(); };
      if (!productPlatform) throw new HttpError(503, "PRODUCT_IDENTITY_DISABLED", "Application sign-in is not configured.");
      const admission = await productPlatform.admitOperating(credential, access.id, "gate");
      currentScope();
      return async () => { await productPlatform!.revalidateOperating(admission); currentScope(); };
    },
    lookup: (runId, actorId, operationId) => authority.lookup(runId, actorId, operationId),
    effectsAllowed: runId => authority.effectsAllowed(runId),
    phase: scannerPhaseBarrier(),
    authorize: (runId, credential, operate) => {
      const role = operatingApplication.currentAccess(credential, runId, operate);
      const access = tenancy.runAccess(runId, credential.current(), operate);
      if (operate && role === "observer")
        throw new HttpError(403, "FORBIDDEN", "Observers cannot operate a reader.");
      return { role, tenantId: access.tenantId, workspaceId: access.id };
    },
  });
  authority.onPersistedState = (runId, state, simulationTime) => {
    const original = scannerFixture.takeOriginal(runId);
    if (original) scanner.captureIssuances(runId, original, simulationTime);
    scanner.captureIssuances(runId, state, simulationTime);
  };
  async function scannerHttp(req: IncomingMessage, res: ServerResponse, url: URL, runId: string, route: string, credential: CredentialAuthority, revalidate: () => Promise<unknown> = async () => {}) {
    const captured = operatingApplication.scopeStamp(credential, runId);
    const currentScope = () => {
      if (operatingApplication.scopeStamp(credential, runId) !== captured) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Reader access changed. Refresh the exact current context.");
    };
    const input = req.method === "GET" ? undefined : await body(req);
    await revalidate(); currentScope();
    if (req.method !== "GET") credential.assertMutation(req);
    const result = await scanner.http(runId, credential, route, req.method ?? "GET", url, input, captureNaming(req, tenancy.runAccess(runId, credential.current()).id, credential.reference.realm));
    await revalidate(); currentScope();
    if (req.method !== "GET") credential.assertMutation(req);
    json(res, result.status, result.body);
  }
  async function operatingHttp(req: IncomingMessage, res: ServerResponse, url: URL, path: string, credential: CredentialAuthority, revalidate: () => Promise<unknown> = async () => {}, admitCommand?: (command: CommandName) => Promise<() => Promise<unknown>>, admitPurpose?: (moduleId: OperatingModuleId) => Promise<() => Promise<unknown>>) {
    const s=credential.current();
    if(req.method!=="GET") credential.assertMutation(req);
      if (path === "/api/v1/runs" && req.method === "POST") {
        const input = await body(req);
        await revalidate(); credential.assertMutation(req);
        await revalidate(); credential.current(); json(res, 201, operatingApplication.create(credential, input));
        return;
      }
      if(path==="/api/v1/invitations/redeem"&&req.method==="POST") { const input=await body(req);await revalidate();credential.assertMutation(req);const joined=operatingApplication.redeem(credential,String(input.token));await revalidate();json(res,200,joined);return; }
      const match = path.match(/^\/api\/v1\/runs\/([^/]+)(?:\/(.*))?$/);
      if (!match)
        throw new HttpError(404, "NOT_FOUND", "This API route was not found.");
      const runId = match[1]!,
        route = match[2] ?? "",
        role = operatingApplication.membership(credential, runId);
      if (
        req.method !== "GET" &&
        !["commands", "rejoin"].includes(route) && !route.startsWith("scanner/") &&
        authority.metadata(runId).status !== "active"
      )
        throw new HttpError(
          409,
          "RUN_REPLACED",
          "This run was reset. Join its replacement before making changes.",
        );
      if (route !== "events") activity(runId);
      if (route.startsWith("scanner/")) {
        await scannerHttp(req, res, url, runId, route.slice(8), credential, revalidate);
        return;
      }
      if (route === "context" && req.method === "GET") {
        await revalidate(); credential.current(); json(res, 200, operatingApplication.context(credential, runId));
        return;
      }
      if (route === "imported-flight/apply" && req.method === "POST") {
        if (role !== "facilitator")
          throw new HttpError(
            403,
            "FORBIDDEN",
            "A facilitator must explicitly apply an imported change.",
          );
        const input = trainingApplyInputSchema.parse(await body(req));
        await revalidate(); credential.assertMutation(req);
        operatingApplication.currentAccess(credential, runId, true);
        const request = canonical(input);
        const prior = store.get(
          "SELECT request,envelope FROM training_apply_requests WHERE run_id=? AND actor_id=? AND operation_id=?",
          runId,
          s.actor_id,
          input.operationId,
        );
        if (prior && prior.request !== request)
          throw new HttpError(
            409,
            "OPERATION_ID_REUSED",
            "This operation identity names a different import request.",
          );
        let envelope: CommandEnvelope;
        if (prior) envelope = JSON.parse(prior.envelope);
        else {
          const row = store.get(
            "SELECT value FROM training_imports WHERE run_id=?",
            runId,
          );
          if (!row)
            throw new HttpError(
              422,
              "TRAINING_IMPORT_REQUIRED",
              "This run has no pinned imported flight.",
            );
          const training = JSON.parse(row.value) as TrainingImport,
            access = tenancy.runAccess(runId, credential.current(), true);
          const current = integrations.captureTrainingFlight(
            operatingApplication.integrationContext(credential, access.id),
            training.importedFlight.id,
          );
          const change = importedChange(
            training,
            current.record,
            authority.snapshot(runId).state,
          );
          envelope = parseCommand({ ...input, ...change });
          store.transaction(() => {
            if (authority.lookup(runId, s.actor_id, envelope.operationId))
              throw new HttpError(409, "OPERATION_ID_REUSED", "This operation already names an original command.");
            operatingApplication.saveNaming(runId, credential, envelope, admitCurrentNaming(credential, access.id, captureNaming(req, access.id, credential.reference.realm)));
            store.run("INSERT INTO training_apply_requests VALUES(?,?,?,?,?)", runId, s.actor_id, envelope.operationId, request, JSON.stringify(envelope));
          });
        }
        const pinned = operationalAttribution.read("simulator", runId, s.actor_id, envelope.operationId)?.clientAttribution ?? null;
        const receipt = await operatingApplication.command(runId, credential, envelope, () => pinned, revalidate);
        await revalidate(); credential.current(); json(res,
          receipt.outcome.status === "pending"
            ? 202
            : receipt.outcome.status === "rejected"
              ? 422
              : 200,
          receipt,
        );
        return;
      }
      if ((route === "snapshot" || route === "") && req.method === "GET") {
        await revalidate(); credential.current(); json(res, 200, operatingApplication.snapshot(credential, runId));
        return;
      }
      if(route==="ramp-work"&&req.method==="GET") {
        await revalidate();if(operatingApplication.currentAccess(credential,runId)!=="facilitator")throw new HttpError(403,"FORBIDDEN","Current facilitator authority is required for retained ramp diagnostics.");
        const flightId=url.searchParams.get("flightLegId"),state=authority.snapshot(runId).state,flight=state.flights.find(f=>f.id===flightId);if(!flight)throw new HttpError(404,"FLIGHT_NOT_FOUND","Choose a resident dated flight.");tenancy.assertRunStateScope(tenancy.runAccess(runId,credential.current()),authority.archives.partition(state,flight.id));const result={flightLegId:flight.id,entries:authority.archives.rampWork(authority,runId,flight.id)};
        await revalidate();if(operatingApplication.currentAccess(credential,runId)!=="facilitator")throw new HttpError(403,"FORBIDDEN","Current facilitator authority is required for retained ramp diagnostics.");const currentState=authority.snapshot(runId).state;if(!currentState.flights.some(current=>current.id===flight.id))throw new HttpError(404,"FLIGHT_NOT_FOUND","This dependency context has retired.");tenancy.assertRunStateScope(tenancy.runAccess(runId,credential.current()),authority.archives.partition(currentState,flight.id));json(res,200,result);return;
      }
      if ((route === "archives" || route.startsWith("archives/")) && req.method === "GET") {
        await revalidate(); credential.current();
        const before=url.searchParams.get("before");if(before!==null&&(!/^[0-9]+$/.test(before)||!Number.isSafeInteger(Number(before))))throw new HttpError(400,"INVALID_CURSOR","Use a retained history timestamp.");
        const beforeFlight=url.searchParams.get("beforeFlight"),limit=url.searchParams.get("limit");
        if(beforeFlight!==null&&(before===null||!beforeFlight.length||beforeFlight.length>200)||limit!==null&&(!/^[1-9]\d*$/.test(limit)||!Number.isSafeInteger(Number(limit))||Number(limit)>100))throw new HttpError(400,"INVALID_CURSOR","Use the retained page cursor and a limit from 1 to 100.");
        const result=route==="archives"?authority.archives.list(runId,before===null?undefined:Number(before),tenancy.runAccess(runId,credential.current()),limit===null?100:Number(limit),beforeFlight??undefined):authority.archives.read(runId,decodeURIComponent(route.slice(9)));
        if("state" in result)result.state=operatingApplication.readState(credential,runId,result.state);
        await revalidate(); credential.current(); json(res,200,result);return;
      }
      if (route === "history" && req.method === "GET") {
        const before = url.searchParams.get("before");
        if (
          before !== null &&
          (!/^[1-9]\d*$/.test(before) || !Number.isSafeInteger(Number(before)))
        )
          throw new HttpError(
            400,
            "INVALID_CURSOR",
            "Use the history page's earlier cursor.",
          );
        await revalidate(); credential.current();
        const historicalFlight=url.searchParams.get("flightLegId"),historicalReservation=url.searchParams.get("reservationId");
        const archived=historicalFlight?authority.archives.resolve(runId,"flights",historicalFlight,false):historicalReservation?authority.archives.resolve(runId,"reservations",historicalReservation,false):undefined;
        if(archived)tenancy.assertRunStateScope(tenancy.runAccess(runId,credential.current()),archived);
      const historyAccess = tenancy.runAccess(runId, credential.current()),
        historyTargets = new Map<string, ReturnType<typeof authority.archives.historyFlight>>();
      const historicalTarget = (id: string) => {
        if (!historyTargets.has(id)) historyTargets.set(id, authority.archives.historyFlight(runId, id));
        return historyTargets.get(id);
      };
      json(res, 200, operationalHistory(authority, runId, {
        reservationId: url.searchParams.get("reservationId") ?? undefined,
        flightLegId: url.searchParams.get("flightLegId") ?? undefined,
        before: before === null ? undefined : Number(before)
      }, (actorId, operationId) => operationalAttribution.read("simulator", runId, actorId, operationId)?.clientAttribution, (receipt, payload, flightIds) => {
        const flights = new Map(authority.archives.replayFlights(runId, receipt.changes, payload).map(flight => [flight.id, flight]));
        for (const id of flightIds) {
          const target = historicalTarget(id);
          if (target) flights.set(id, target.flight);
        }
        if ([...flights.keys()].some(id => historicalTarget(id)?.visible === false)) return false;
        try {
          tenancy.assertRunStateScope(historyAccess, {
            flights: [...flights.values()]
          });
          return true;
        } catch (error) {
          if (error instanceof HttpError && error.status === 403) return false;
          throw error;
        }
      }));
        return;
      }
      if (route === "delivery/restore" && req.method === "POST") {
        if (role !== "facilitator")
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Only a facilitator controls delivery exercises.",
          );
        const b = await body(req);
        await revalidate(); credential.assertMutation(req);
        if (
          !store.get(
            "SELECT id FROM workstations WHERE id=? AND run_id=?",
            b.workstationId,
            runId,
          )
        )
          throw new HttpError(
            422,
            "WORKSTATION_NOT_FOUND",
            "Choose a workstation in this run.",
          );
        if (operatingApplication.currentAccess(credential, runId, true) !== "facilitator")
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Only a facilitator controls delivery exercises.",
          );
        store.run(
          "UPDATE workstations SET fault_delay=0 WHERE id=?",
          b.workstationId,
        );
        authority.onCommit(runId);
        await revalidate(); credential.current(); json(res, 200, { status: "restored" });
        return;
      }
      if (route === "rejoin" && req.method === "POST") {
        const old = authority.metadata(runId);
        if (old.status !== "replaced" || !old.replacement)
          throw new HttpError(
            422,
            "REPLACEMENT_NOT_AVAILABLE",
            "This run has no replacement to join.",
          );
        tenancy.runAccess(old.replacement, credential.current());
        const next = authority.metadata(old.replacement);
        if (next.status !== "active" || !syntheticEnvironments.retentionProtectedRun(next.id) && next.retained_until <= now())
          throw new HttpError(
            409,
            "REPLACEMENT_NOT_AVAILABLE",
            "The replacement is no longer active.",
          );
        const existing = store.get(
          "SELECT role,revoked FROM memberships WHERE run_id=? AND actor_id=?",
          next.id,
          s.actor_id,
        );
        if (existing?.revoked)
          throw new HttpError(
            403,
            "MEMBERSHIP_REVOKED",
            "Your replacement run membership was revoked. Request a fresh facilitator invitation.",
          );
        store.run(
          "INSERT INTO memberships(run_id,actor_id,role) VALUES(?,?,?) ON CONFLICT(run_id,actor_id) DO NOTHING",
          next.id,
          s.actor_id,
          role,
        );
        activity(next.id);
        await revalidate();
        const target = authority.metadata(next.id);
        if (target.status !== "active" || !syntheticEnvironments.retentionProtectedRun(target.id) && target.retained_until <= now())
          throw new HttpError(409, "REPLACEMENT_NOT_AVAILABLE", "The replacement is no longer active.");
        // The original URL callback fences the old run. Private bytes belong to this target.
        const deliveredRole = operatingApplication.membership(credential, next.id);
        json(res, 200, {
          runId: next.id,
          role: deliveredRole,
          snapshot: operatingApplication.snapshot(credential, next.id),
        });
        return;
      }
      if (route === "presence" && req.method === "POST") {
        await revalidate(); credential.assertMutation(req);
        await revalidate(); credential.current(); json(res, 200, { status: "present" });
        return;
      }
      if (route === "workstations" && req.method === "GET") {
        await revalidate();credential.current();
        json(res,200,{workstations:store.all("SELECT id AS workstationId,mode,reader_id AS readerId FROM workstations WHERE run_id=? AND actor_id=?",runId,s.actor_id)});return;
      }
      if (route === "workstations" && req.method === "POST") {
        if (role === "observer")
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Observers do not register operating devices.",
          );
        const b = await body(req),
          mode = String(b.mode ?? "lobby").toLowerCase();
        if (!["lobby", "gate"].includes(mode))
          throw new HttpError(422, "INVALID_MODE", "Choose Lobby or Gate.");
        const registrationRevalidate = mode === "gate" && admitPurpose
          ? await admitPurpose("gate") : revalidate;
        const result = await authority.queue(runId, async () => {
          await registrationRevalidate();
          const effectiveRole = operatingApplication.currentAccess(credential, runId, true);
          if (effectiveRole === "observer")
            throw new HttpError(
              403,
              "FORBIDDEN",
              "Observers do not register operating devices.",
            );
          const snap = authority.snapshot(runId);
          if (snap.run.status !== "active")
            throw new HttpError(
              409,
              "RUN_REPLACED",
              "Register in the replacement run.",
            );
          if (!snap.state.stations.some((x) => x.code === (b.station ?? "JFK")))
            throw new HttpError(
              422,
              "INVALID_STATION",
              "Choose a supported station.",
            );
          const id = randomUUID(),
            template =
              mode === "gate"
                ? snap.state.devices.find(
                    (d) => d.type === "reader" && !d.workstationId,
                  )
                : undefined,
            readerId =
              mode === "gate" ? (template?.id ?? `reader-${id}`) : undefined;
          const devices =
            mode === "lobby"
              ? snap.state.devices
                  .filter((d) => d.type !== "reader" && !d.workstationId)
                  .map((d) => d.id)
              : [readerId!];
          const ws = {
            id,
            mode: mode as "lobby" | "gate",
            station: b.station ?? "JFK",
            deviceIds: devices,
          };
          snap.state.workstations.push(ws);
          if (readerId) {
            if (template) template.workstationId = id;
            else
              snap.state.devices.push({
                id: readerId,
                type: "reader",
                state: "online",
                bindingRevision: 1,
                revision: 1,
                workstationId: id,
              });
          }
          store.transaction(() => {
            store.run(
              "INSERT INTO workstations(id,run_id,actor_id,mode,reader_id) VALUES(?,?,?,?,?)",
              id,
              runId,
              s.actor_id,
              mode,
              readerId ?? null,
            );
            authority.save(
              runId,
              snap.state,
              snap.clock,
              authority.pending(runId),
              "workstation.registered",
              randomUUID(),
              {
                updates: [
                  { collection: "workstations", entity: ws },
                  ...(readerId
                    ? [
                        {
                          collection: "devices" as const,
                          entity: snap.state.devices.find(
                            (d) => d.id === readerId,
                          )!,
                        },
                      ]
                    : []),
                ],
                tombstones: [],
              },
            );
          });
          authority.onCommit(runId);
          return {
            workstationId: id,
            readerId,
            workstation: ws,
            snapshot: authority.snapshot(runId),
          };
        });
        await registrationRevalidate(); credential.current(); json(res, 201, result);
        return;
      }
      if (
        (route === "search" ||
          route === "search/flights" ||
          route === "search/pnrs") &&
        req.method === "GET"
      ) {
        const state = authority.snapshot(runId).state;
        const q = (url.searchParams.get("q") ?? "").trim().toUpperCase();
        const station = url.searchParams.get("station"),
          date = url.searchParams.get("date");
        const type = url.searchParams.get("type");
        const flights = state.flights.filter(
          (f) =>
            (!q ||
              f.displayFlight.toUpperCase().includes(q) ||
              f.flightNumber === q.replace(new RegExp(`^${nativeOperatingCarrier(f)}\\s*`), "")) &&
            (!station || f.departureStation === station) &&
            (!date || (f.departureLocalDate ?? f.originDate) === date),
        );
        const passengers = state.passengers.filter((p) =>
          p.familyName.toUpperCase().includes(q),
        );
        const reservations = state.reservations.filter(
          (r) =>
            r.locator.toUpperCase() === q ||
            r.passengerIds.some((id) => passengers.some((p) => p.id === id)),
        );
        await revalidate(); credential.current(); json(res, 200, {
          flights: type === "pnr" ? [] : flights,
          reservations: type === "flight" ? [] : reservations,
          passengers: type === "flight" ? [] : passengers,
        });
        return;
      }
      if (route === "commands" && req.method === "POST") {
        const capturedNaming = captureNaming(req, tenancy.runAccess(runId, credential.current()).id, credential.reference.realm);
        let envelope: CommandEnvelope;
        try {
          envelope = parseCommand(await body(req));
        } catch (error) {
          if (error instanceof HttpError) throw error;
          throw new HttpError(
            400,
            "INVALID_COMMAND",
            "The command fields do not match the supported contract.",
          );
        }
        const commandRevalidate = admitCommand ? await admitCommand(envelope.command) : revalidate;
        const result = await operatingApplication.command(runId, credential, envelope, () => admitCurrentNaming(credential, tenancy.runAccess(runId, credential.current()).id, capturedNaming), commandRevalidate);
        await commandRevalidate(); credential.current();
        const lost = store.get(
          "SELECT lose_reply FROM workstations WHERE id=?",
          envelope.workstationId,
        )?.lose_reply;
        if (
          lost &&
          result.outcome.status === "committed" &&
          envelope.command !== "loseNextReply"
        ) {
          store.run(
            "UPDATE workstations SET lose_reply=0 WHERE id=?",
            envelope.workstationId,
          );
          // Sending headers first prevents a browser from transparently retrying a connection
          // that disappeared before any response. The declared length then proves truncation.
          const encoded = Buffer.from(JSON.stringify(result));
          res.writeHead(200, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
            "Content-Length": encoded.length,
            Connection: "close",
          });
          res.flushHeaders();
          res.write(
            encoded.subarray(0, Math.min(96, encoded.length - 1)),
            () => {
              const interrupt = setTimeout(() => res.destroy(), 50);
              interrupt.unref();
            },
          );
          return;
        }
        json(res,
          result.outcome.status === "pending"
            ? 202
            : result.outcome.status === "committed"
              ? 200
              : ["STALE_CONTEXT", "OPERATION_ID_REUSED"].includes(
                    result.outcome.code,
                  )
                ? 409
                : 422,
          result,
        );
        return;
      }
      const attributionRoute = route.match(/^operations\/([^/]+)\/client-attribution$/);
      if (attributionRoute && req.method === "GET") {
        const operationId = attributionRoute[1]!;
        if (!authority.lookup(runId, s.actor_id, operationId))
          throw new HttpError(404, "OPERATION_NOT_FOUND", "This operation has no recorded outcome.");
        const original = store.get("SELECT envelope FROM receipts WHERE run_id=? AND actor_id=? AND operation_id=?", runId, s.actor_id, operationId)
          ?? store.get("SELECT envelope FROM intents WHERE run_id=? AND actor_id=? AND operation_id=?", runId, s.actor_id, operationId);
        const access = tenancy.runAccess(runId, credential.current());
        await revalidate(); credential.current(); json(res, 200, operationClientAttributionSchema.parse(operationalAttribution.read("simulator", runId, s.actor_id, operationId) ?? {
          contractVersion: 1, operationId, runId, tenantId: access.tenantId, workspaceId: access.id,
          actorId: s.actor_id, workstationId: JSON.parse(original!.envelope).workstationId, clientAttribution: null,
        }));
        return;
      }
      if (
        (route.startsWith("operations/") || route.startsWith("receipts/")) &&
        req.method === "GET"
      ) {
        const receipt = authority.lookup(
          runId,
          s.actor_id,
          route.split("/")[1]!,
        );
        if (!receipt)
          throw new HttpError(
            404,
            "OPERATION_NOT_FOUND",
            "This operation has no recorded outcome.",
          );
        await revalidate(); credential.current(); json(res, receipt.outcome.status === "pending" ? 202 : 200, receipt);
        return;
      }
      if (route === "invitations" && req.method === "POST") {
        if (role !== "facilitator")
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Only a facilitator can invite participants.",
          );
        const b = await body(req);
        await revalidate(); credential.assertMutation(req);
        if (!["airport-agent", "observer"].includes(b.role))
          throw new HttpError(
            422,
            "INVALID_ROLE",
            "Choose airport-agent or observer.",
          );
        if (operatingApplication.currentAccess(credential, runId, true) !== "facilitator")
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Only a facilitator can invite participants.",
          );
        const token = opaque(),
          expiresAt = now() + 900000;
        store.run(
          "INSERT INTO invitations VALUES(?,?,?,?,0)",
          digest(token),
          runId,
          b.role,
          expiresAt,
        );
        await revalidate(); credential.current(); json(res, 201, {
          token,
          expiresAt: new Date(expiresAt).toISOString(),
          runId,
          role: b.role,
        });
        return;
      }
      if (route === "memberships" && req.method === "GET") {
        await revalidate(); credential.current();
        json(res, 200, operatingApplication.members(credential, runId)); return;
      }
      if (route.startsWith("memberships/") && req.method === "DELETE") {
        if (role !== "facilitator")
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Only a facilitator can revoke membership.",
          );
        const actor = route.split("/")[1];
        if (actor === s.actor_id)
          throw new HttpError(
            422,
            "OWNER_MEMBERSHIP",
            "The owner membership cannot be revoked.",
          );
        await revalidate(); credential.assertMutation(req);
        if (operatingApplication.currentAccess(credential, runId, true) !== "facilitator")
          throw new HttpError(403, "FACILITATOR_REQUIRED", "Only a current run facilitator can revoke membership.");
        store.run(
          "UPDATE memberships SET revoked=1 WHERE run_id=? AND actor_id=?",
          runId,
          actor,
        );
        for (const c of streams.get(runId) ?? [])
          if (c.actorId === actor) c.res.end();
        await revalidate(); credential.current(); json(res, 200, { status: "revoked" });
        return;
      }
      if (route === "flights/preview" && req.method === "POST") {
        if (role !== "facilitator")
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Only a facilitator can add flights.",
          );
        const input = await body(req);
        const preview = await authority.queue(runId, async () => {
          await revalidate();
          if (operatingApplication.currentAccess(credential, runId, true) !== "facilitator")
            throw new HttpError(
              403,
              "FORBIDDEN",
              "Only a facilitator can add flights.",
            );
          const snap = authority.snapshot(runId);
          try {
            const p = createFlightPreview(
              input,
              snap.state,
              snap.clock.simulationTime,
              {
                previewId: randomUUID(),
                wallTime: new Date(now()).toISOString(),
              },
            );
            tenancy.assertRunStateScope(tenancy.runAccess(runId, credential.current(), true), p.records);
            store.run(
              "INSERT INTO previews VALUES(?,?,?,?,?)",
              p.id,
              runId,
              s.actor_id,
              Date.parse(p.expiresAt),
              JSON.stringify(p),
            );
            return p;
          } catch (error) {
            if (error instanceof HttpError) throw error;
            const code =
              error instanceof Error ? error.message : "PREVIEW_INVALID";
            const messages: Record<string, string> = {
              AMBIGUOUS_LOCAL_TIME:
                "This local time occurs twice at the departure station. Choose an unambiguous time.",
              NONEXISTENT_LOCAL_TIME:
                "This local time does not exist at the departure station. Choose a time outside the clock change.",
              INVALID_LOCAL_DATE: "Enter a valid calendar date.",
              INVALID_LOCAL_TIME: "Enter a departure time in HH:MM format.",
              FLIGHT_LIMIT_REACHED:
                "This run already has three flights. Use an Empty lab run or reset.",
              DIFFERENT_STATIONS_REQUIRED:
                "Choose different departure and arrival stations.",
              STATION_NOT_FOUND: "Choose one of the supported lab stations.",
              DEPARTURE_TOO_SOON:
                "Departure must be at least 45 simulation minutes ahead. Choose a later time.",
              LAYOUT_NOT_FOUND:
                "Choose the supported synthetic aircraft layout.",
              MANIFEST_OVER_CAPACITY:
                "The selected manifest exceeds the aircraft capacity.",
              DUPLICATE_FLIGHT:
                "This dated flight already exists. Choose another number, date, or route.",
              PREVIEW_IDENTITY_COLLISION:
                "The preview identities conflict with existing records. Create a fresh flight preview.",
            };
            throw new HttpError(
              422,
              messages[code] ? code : "PREVIEW_INVALID",
              messages[code] ??
                "Review the flight number, dates, stations, duration, layout, and manifest profile.",
            );
          }
        });
        await revalidate(); credential.current(); json(res, 201, {
          ...preview,
          previewId: preview.id,
          flight: preview.records.flights[0],
          validationFailures: [],
        });
        return;
      }
      if (route === "export" && req.method === "GET") {
        if (role !== "facilitator")
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Only a facilitator can export this run.",
          );
        const r = authority.record(runId);
        await revalidate(); credential.current(); json(res, 200, {
          schemaVersion: 1,
          runId,
          versions: authority.snapshot(runId).state.versions,
          initialState: JSON.parse(r.initial_state),
          commands: store
            .all(
              "SELECT actor_id,operation_id,envelope,receipt FROM receipts WHERE run_id=? ORDER BY created,rowid",
              runId,
            )
            .map((row) => ({
              input: JSON.parse(row.envelope),
              outcome: JSON.parse(row.receipt),
              ...(operationalAttribution.read("simulator", runId, row.actor_id, row.operation_id)?.clientAttribution
                ? { clientAttribution: operationalAttribution.read("simulator", runId, row.actor_id, row.operation_id)!.clientAttribution } : {}),
            })),
          clockControls: store
            .all("SELECT actor_id,operation_id,envelope,target FROM intents WHERE run_id=?", runId)
            .map((row) => ({
              input: JSON.parse(row.envelope),
              target: row.target,
              ...(operationalAttribution.read("simulator", runId, row.actor_id, row.operation_id)?.clientAttribution
                ? { clientAttribution: operationalAttribution.read("simulator", runId, row.actor_id, row.operation_id)!.clientAttribution } : {}),
            })),
          pendingWork: authority.pending(runId),
          finalSnapshot: authority.snapshot(runId),
        });
        return;
      }
      if (route === "events" && req.method === "GET") {
        const raw =
          url.searchParams.get("after") ??
          req.headers["last-event-id"]?.toString().split(":").at(-1) ??
          "0";
        if (!/^\d+$/.test(raw))
          throw new HttpError(
            400,
            "INVALID_CURSOR",
            "Use the applied snapshot cursor.",
          );
        const workstationId =
          url.searchParams.get("workstationId") ?? undefined;
        if (
          workstationId &&
          !store.get(
            "SELECT id FROM workstations WHERE id=? AND run_id=? AND actor_id=?",
            workstationId,
            runId,
            s.actor_id,
          )
        )
          throw new HttpError(
            403,
            "WORKSTATION_REQUIRED",
            "Use your authorized workstation.",
          );
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        res.write(": connected\n\n");
        const client = {
          res,
          actorId: s.actor_id,
          credential, revalidate,
          workstationId,
          workspaceVersion: tenancy.runAccess(runId, credential.current()).visibilityVersion,
          cursor: Number(raw),
          timer: undefined as unknown as ReturnType<typeof setInterval>,
        };
        let lastHeartbeat = now();
        client.timer = setInterval(() => {
          drain(runId, client);
          if (
            !res.writableEnded &&
            !res.destroyed &&
            now() - lastHeartbeat >= 15000
          ) {
            res.write(": heartbeat\n\n");
            lastHeartbeat = now();
          }
        }, 250);
        let bucket = streams.get(runId);
        if (!bucket) {
          bucket = new Set();
          streams.set(runId, bucket);
        }
        bucket.add(client);
        drain(runId, client);
        res.on("close", () => {
          clearInterval(client.timer);
          bucket!.delete(client);
        });
        return;
      }
      throw new HttpError(404, "NOT_FOUND", "This API route was not found.");
  }
  const server = createServer(async (req, res) => {
    const finishRequest = config.runtimeTelemetry?.begin("pendingRequests");
    try {
      const url = new URL(req.url ?? "/", origin);
      // Only this explicit adapter selects the demo credential. The named and retained routes stay strict.
      const demoOperations = url.pathname.startsWith("/api/v1/demo/operations/");
      const path = demoOperations ? url.pathname.replace("/api/v1/demo/operations", "/api/v1/app/operations") : url.pathname;
      res.setHeader("X-Content-Type-Options", "nosniff");
      if (req.headers.origin === origin) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Access-Control-Allow-Credentials", "true");
        res.setHeader("Vary", "Origin");
      }
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type,X-CSRF-Token,Idempotency-Key",
        });
        res.end();
        return;
      }
      if (path === "/health/live") {
        json(res, 200, { status: "ok" });
        return;
      }
      if (path === "/health/ready") {
        store.get("SELECT 1");
        json(res, closing || schedulerFailures.size ? 503 : 200, {
          status: closing
            ? "stopping"
            : schedulerFailures.size
              ? "scheduler-unavailable"
              : "ready",
          sqliteVersion,
          schemaVersion: 1,
        });
        return;
      }
      if (path.startsWith("/api/auth/")) {
        if (!productIdentity) throw new HttpError(503, "PRODUCT_IDENTITY_DISABLED", "Application sign-in is not configured.");
        if (closing) throw new HttpError(503, "SERVICE_STOPPING", "The service is stopping.");
        await productIdentity.handle(req, res);
        return;
      }
      if (path === "/api/v1/app/agent-tasks" || path.startsWith("/api/v1/app/agent-tasks/") || path.startsWith("/api/v1/app/agent-requests/")) {
        if (closing) throw new HttpError(503, "SERVICE_STOPPING", "The service is stopping.");
        const admittedCredential = await credentials.product(req);
        if (!agentApplication) throw new HttpError(503, "AGENT_RUNTIME_DISABLED", "The synthetic agent runtime is not configured.");
        const mutation = req.method !== "GET";
        const credential: CredentialAuthority = mutation ? Object.freeze({ reference: admittedCredential.reference,
          current: () => { admittedCredential.assertMutation(req); return admittedCredential.current(); },
          assertMutation: (request: IncomingMessage) => admittedCredential.assertMutation(request) }) : admittedCredential;
        if (mutation) credential.assertMutation(req);
        const creationOutcome = path.match(/^\/api\/v1\/app\/agent-tasks\/creations\/([^/]+)(?:\/(fence))?$/);
        const mutationOutcome = path.match(/^\/api\/v1\/app\/agent-requests\/([^/]+)(?:\/(fence))?$/);
        const outcome = creationOutcome ?? mutationOutcome;
        if (outcome) {
          const requestId = agentPathId(outcome[1]!), fence = !!outcome[2];
          if (req.method !== (fence ? "POST" : "GET")) throw new HttpError(405, "METHOD_NOT_ALLOWED", "Use the registered request outcome method.");
          const raw = fence ? await agentBody(req) : undefined;
          if (fence) credential.assertMutation(req); else credential.current();
          const input = fence ? agentTaskRequestFenceSchema.safeParse(raw) : undefined;
          if (input && !input.success || fence && req.headers["idempotency-key"] !== requestId) throw new HttpError(400, "AGENT_INPUT_INVALID", "Send an exact request fence.");
          const targetUrl = new URL(url); for (const key of [...targetUrl.searchParams.keys()]) if (key !== "target") targetUrl.searchParams.delete(key);
          const target = input?.success ? input.data.authorityTarget : agentTarget(targetUrl);
          const requestDigest = input?.success ? input.data.requestDigest : url.searchParams.get("digest") ?? "";
          if (!/^[a-f0-9]{64}$/.test(requestDigest)) throw new HttpError(400, "AGENT_INPUT_INVALID", "Send the exact original request digest.");
          const family = creationOutcome ? "task.create" : input?.success ? input.data.routeFamily ?? "" : url.searchParams.get("routeFamily") ?? "";
          const taskId = input?.success ? input.data.taskId : url.searchParams.get("taskId") ?? undefined;
          json(res, 200, await agentApplication.requestOutcome(credential, target, family, requestId, requestDigest, fence, taskId)); return;
        }
        if (path === "/api/v1/app/agent-tasks/scopes" && req.method === "POST") {
          const raw = await agentBody(req), input = agentTaskScopeResolveSchema.safeParse(raw); credential.assertMutation(req);
          if (!input.success) throw new HttpError(400, "AGENT_INPUT_INVALID", "Select an exact registered agent scope.");
          const result = await agentApplication.resolveScope(credential, input.data); credential.assertMutation(req); json(res, 200, result); return;
        }
        if (path === "/api/v1/app/agent-tasks") {
          if (req.method === "GET") { json(res, 200, await agentApplication.list(credential, agentTarget(url))); return; }
          if (req.method === "POST") { const raw = await agentBody(req); credential.assertMutation(req); if (req.headers["idempotency-key"] === undefined) throw new HttpError(400, "AGENT_INPUT_INVALID", "Task mutations require the exact Idempotency-Key."); const input = agentInput(req, agentTaskCreateSchema, raw); json(res, 201, await agentApplication.create(credential, input)); return; }
        }
        if (path === "/api/v1/app/agent-tasks/originals" && req.method === "GET") {
          const targetUrl = new URL(url); targetUrl.searchParams.delete("cursor"); targetUrl.searchParams.delete("publication");
          const target = agentTarget(targetUrl), publication = url.searchParams.get("publication");
          if (publication !== null) {
            if (publication.length > 8192 || url.searchParams.has("cursor")) throw new HttpError(400, "AGENT_INPUT_INVALID", "Use a bounded original publication check without a history cursor.");
            let input: unknown; try { input = JSON.parse(publication); } catch { throw new HttpError(400, "AGENT_INPUT_INVALID", "Use exact original publication witnesses."); }
            const parsed = agentOriginalPublicationSchema.safeParse(input);
            if (!parsed.success) throw new HttpError(400, "AGENT_INPUT_INVALID", "Use bounded exact original publication witnesses.");
            const current = await agentApplication.verifyOriginalPublication(credential, target, parsed.data);
            json(res, 200, current()); return;
          }
          json(res, 200, await agentApplication.actionOriginals(credential, target, url.searchParams.get("cursor") ?? undefined)); return;
        }
        const actionOutcome = path.match(/^\/api\/v1\/app\/agent-tasks\/([^/]+)\/actions\/([^/]+)\/outcome$/);
        if (actionOutcome && req.method === "GET") {
          const taskId = agentPathId(actionOutcome[1]!), actionId = agentPathId(actionOutcome[2]!);
          const original = await agentApplication.actionOutcome(credential, taskId, actionId);
          const witness = agentApplication.originalPublicationWitness(credential, taskId, actionId);
          if (witness) res.setHeader("X-Agent-Original-Publication", JSON.stringify(witness));
          json(res, 200, original); return;
        }
        const route = path.match(/^\/api\/v1\/app\/agent-tasks\/([^/]+)(?:\/(reviews|decisions|inputs|control|execute|activity|events))?$/);
        if (route) {
          const taskId = agentPathId(route[1]!), action = route[2];
          if (req.method === "GET" && !action) { json(res, 200, await agentApplication.view(credential, taskId)); return; }
          if (req.method === "GET" && action === "activity") {
            const after = Number(url.searchParams.get("after") ?? 0); if (!Number.isSafeInteger(after) || after < 0) throw new HttpError(400, "AGENT_INPUT_INVALID", "Use a bounded activity cursor.");
            json(res, 200, await agentApplication.activities(credential, taskId, after)); return;
          }
          if (req.method === "GET" && action === "events") {
            await agentApplication.view(credential, taskId); credential.current();
            res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" });
            let ended = false, sending = false, pending = true, sequence = 0, revision = 0;
            const send = async () => {
              if (ended) return; pending = true; if (sending) return; sending = true;
              try {
                while (pending && !ended) {
                  pending = false; const view = await agentApplication.view(credential, taskId); credential.current();
                  if (ended) break;
                  const items = agentApplication.repository.activities(taskId, sequence), latestSequence = items.at(-1)?.sequence ?? sequence;
                  if (view.revision !== revision || latestSequence !== sequence) {
                    revision = view.revision; sequence = Math.max(1, latestSequence);
                    res.write(`id: ${sequence}\nevent: task\ndata: ${JSON.stringify({ taskId, sequence, revision, kind: "changed", referenceIds: items.flatMap(item => item.referenceIds).slice(-8) })}\n\n`);
                  }
                }
              } catch {
                if (!ended) { res.write(`event: task\ndata: ${JSON.stringify({ taskId, sequence: Math.max(1, sequence), revision: Math.max(1, revision), kind: "scope_revoked", referenceIds: [] })}\n\n`); cleanup(); res.end(); }
              } finally { sending = false; }
            };
            const remove = store.onCommit(() => { void send(); });
            const heartbeat = setInterval(() => { void send(); }, 15_000); heartbeat.unref();
            const cleanup = () => { ended = true; clearInterval(heartbeat); remove(); agentStreams.delete(cleanup); if (!res.writableEnded) res.end(); };
            agentStreams.add(cleanup); res.on("close", cleanup); void send(); return;
          }
          if (req.method === "POST") {
            const raw = await agentBody(req); credential.assertMutation(req);
            if (req.headers["idempotency-key"] === undefined) throw new HttpError(400, "AGENT_INPUT_INVALID", "Task mutations require the exact Idempotency-Key.");
            const result = action === "reviews" ? await agentApplication.review(credential, taskId, agentInput(req, agentTaskReviewSubmitSchema, raw))
              : action === "decisions" ? await agentApplication.decision(credential, taskId, agentInput(req, agentTaskDecisionSubmitSchema, raw))
              : action === "inputs" ? await agentApplication.input(credential, taskId, agentInput(req, agentTaskInputSubmitSchema, raw))
              : action === "execute" ? await agentApplication.executeApproved(credential, taskId, agentInput(req, agentTaskExecuteSchema, raw))
              : action === "control" ? await agentApplication.control(credential, taskId, agentInput(req, agentTaskControlSchema, raw)) : undefined;
            if (result) { json(res, action === "control" ? 200 : 201, result); return; }
          }
        }
        throw new HttpError(404, "NOT_FOUND", "This agent task endpoint is unavailable.");
      }
      if (path === "/api/v1/app/agents" || path.startsWith("/api/v1/app/agent-installations") || path.startsWith("/api/v1/app/agent-authorizations")) {
        if (closing) throw new HttpError(503, "SERVICE_STOPPING", "The service is stopping.");
        const credential = await credentials.product(req);
        const mutation = req.method !== "GET";
        if (mutation) credential.assertMutation(req);
        if (path === "/api/v1/app/agents" && req.method === "GET") {
          const result = agentAuthorization.catalog(credential, agentTarget(url));
          credential.current(); json(res, 200, result); return;
        }
        const installationRoute = path.match(/^\/api\/v1\/app\/agent-installations(?:\/([^/]+)(?:\/(grants)(?:\/([^/]+))?)?)?$/);
        if (installationRoute) {
          if (!productPlatform) throw new HttpError(503, "PRODUCT_IDENTITY_DISABLED", "Application sign-in is not configured.");
          const admission = await productPlatform.admitAdministration(credential);
          if (mutation) credential.assertMutation(req); else credential.current();
          const input = mutation ? await agentBody(req) : undefined;
          await productPlatform.revalidateAdministration(admission);
          if (mutation) credential.assertMutation(req); else credential.current();
          const installationId = installationRoute[1] ? agentPathId(installationRoute[1]) : undefined;
          const grantRoute = installationRoute[2];
          const actorId = installationRoute[3] ? agentPathId(installationRoute[3]) : undefined;
          if (!installationId && req.method === "POST") {
            const request = agentInput(req, agentInstallationCreateRequestSchema, input);
            json(res, 201, agentAuthorization.createInstallation(credential, request)); return;
          }
          if (installationId && !grantRoute && req.method === "GET") {
            json(res, 200, agentAuthorization.installation(credential, installationId)); return;
          }
          if (installationId && !grantRoute && req.method === "PATCH") {
            const request = agentInput(req, agentInstallationUpdateRequestSchema, input);
            json(res, 200, agentAuthorization.updateInstallation(credential, installationId, request)); return;
          }
          if (installationId && grantRoute && !actorId && req.method === "GET") {
            json(res, 200, agentAuthorization.grants(credential, installationId)); return;
          }
          if (installationId && actorId && req.method === "PUT") {
            const request = agentInput(req, agentExecutionGrantRequestSchema, input);
            json(res, 200, agentAuthorization.setExecutionGrant(credential, installationId, actorId, request)); return;
          }
          if (installationId && actorId && req.method === "DELETE") {
            const request = agentInput(req, agentExecutionGrantRevokeRequestSchema, input);
            json(res, 200, agentAuthorization.revokeExecutionGrant(credential, installationId, actorId, request)); return;
          }
        }
        const authorizationRoute = path.match(/^\/api\/v1\/app\/agent-authorizations(?:\/([^/]+)(?:\/(renew|stop))?)?$/);
        if (authorizationRoute) {
          const input = mutation ? await agentBody(req) : undefined;
          if (mutation) credential.assertMutation(req); else credential.current();
          const authorizationId = authorizationRoute[1] ? agentPathId(authorizationRoute[1]) : undefined;
          const control = authorizationRoute[2];
          if (!authorizationId && req.method === "POST") {
            const request = agentInput(req, agentAuthorizationCreateRequestSchema, input);
            json(res, 201, agentAuthorization.createAuthorization(credential, request)); return;
          }
          if (authorizationId && !control && req.method === "GET") {
            json(res, 200, agentAuthorization.authorization(credential, authorizationId)); return;
          }
          if (authorizationId && control === "renew" && req.method === "POST") {
            const request = agentInput(req, agentAuthorizationRenewRequestSchema, input);
            json(res, 200, agentAuthorization.renewAuthorization(credential, authorizationId, request)); return;
          }
          if (authorizationId && control === "stop" && req.method === "POST") {
            const request = agentInput(req, agentAuthorizationStopRequestSchema, input);
            json(res, 200, agentAuthorization.stopAuthorization(credential, authorizationId, request)); return;
          }
        }
        throw new HttpError(404, "NOT_FOUND", "This agent authorization endpoint is unavailable.");
      }
      if (path === "/api/v1/demo/bootstrap" && req.method === "GET") {
        if (closing) throw new HttpError(503, "SERVICE_STOPPING", "The service is stopping.");
        const session = auth(req), credential = credentials.legacy(session);
        const result = await productPlatform!.demoBootstrap(credential, { csrfToken: session.csrf, expiresAt: new Date(session.expires).toISOString() });
        credential.current(); json(res, 200, result); return;
      }
      const demoModule = path.match(/^\/api\/v1\/demo\/workspaces\/([^/]+)\/modules\/([^/]+)$/);
      if (demoModule && req.method === "GET") {
        if (closing) throw new HttpError(503, "SERVICE_STOPPING", "The service is stopping.");
        const credential = credentials.legacy(auth(req));
        const result = await productPlatform!.demoModule(credential, decodeURIComponent(demoModule[1]!), demoModule[2]!);
        credential.current(); json(res, 200, result); return;
      }
      if (path.startsWith("/api/v1/app/operations/")) {
        if (closing) throw new HttpError(503, "SERVICE_STOPPING", "The service is stopping.");
        const credential = demoOperations ? credentials.legacy(auth(req)) : await credentials.product(req);
        if (req.method !== "GET") credential.assertMutation(req);
        if (path === "/api/v1/app/operations/platform/context" && req.method === "GET") {
          json(res, 200, platformApplication.context(credential)); return;
        }
        if (!productPlatform) throw new HttpError(503, "PRODUCT_IDENTITY_DISABLED", "Application sign-in is not configured.");
        const nativeSchema = path.match(/^\/api\/v1\/app\/operations\/platform\/workspaces\/([^/]+)\/customer-schema\/(context|registry|grants(?:\/[^/]+)?|drafts|preview|publish|field-catalog|staff-targets|snapshot|query|export|tool|edits|receipts\/[^/]+(?:\/client-attribution)?|events)$/);
        if (nativeSchema) {
          const workspaceId = decodeURIComponent(nativeSchema[1]!), route = nativeSchema[2]!;
          const syntheticRunId = url.searchParams.get("runId"), environmentStamp = syntheticRunId ? canonical(syntheticEnvironments.stamp(syntheticRunId, credential.current())) : null;
          const currentEnvironment = () => { if (syntheticRunId && canonical(syntheticEnvironments.stamp(syntheticRunId, credential.current())) !== environmentStamp) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Environment participation changed. Refresh the exact context."); };
          const admission = await productPlatform.admitFields(credential, workspaceId); currentEnvironment();
          const consumer = !/^(context|registry|grants(?:\/[^/]+)?|drafts|preview|publish)$/.test(route);
          const context = consumer ? schemaApplication.consumerContext(credential, workspaceId, url) : schemaApplication.context(credential, workspaceId, url);
          const captured = consumer ? schemaApplication.view(context) : undefined;
          const naming = route === "edits" ? captureNaming(req, workspaceId, credential.reference.realm) : undefined;
          const input = req.method === "POST" ? await body(req, CUSTOMER_SCHEMA_LIMITS.bundleBytes) : undefined;
          const revalidate = async () => {
            await productPlatform!.revalidateFields(admission);
            if (req.method !== "GET") credential.assertMutation(req);
            context.authorize();
            currentEnvironment(); if (captured) schemaApplication.revalidate(context, captured);
          };
          const deliver = async (status: number, value: unknown) => { await revalidate(); json(res, status, value); };
          const readInput = () => {
            const params = url.searchParams;
            let reader: unknown;
            if (params.has("reader")) {
              const raw = params.get("reader")!;
              if (raw.length > 4096) throw new HttpError(400, "INVALID_REQUEST", "Reader declarations exceed the supported limit.");
              try { reader = JSON.parse(raw); } catch { throw new HttpError(400, "INVALID_REQUEST", "Supply a valid reader declaration."); }
            }
            return customerSnapshotRequestSchema.parse({ ...(params.has("fields") ? { fields: params.get("fields")!.split(",").filter(Boolean) } : {}), ...(params.has("cursor") ? { cursor: params.get("cursor")! } : {}), ...(reader !== undefined ? { reader } : {}) });
          };
          await revalidate();
          if (req.method === "GET" && route === "context") { json(res, 200, schemaApplication.view(context)); return; }
          if (req.method === "GET" && route === "registry") { json(res, 200, customerSchemas.registry(context)); return; }
          if (req.method === "GET" && route === "grants") { json(res, 200, customerSchemas.grants(context)); return; }
          if (req.method === "POST" && route === "registry") { json(res, 201, customerSchemas.registerPermission(context, input)); return; }
          if (req.method === "POST" && route === "grants") { json(res, 201, customerSchemas.setGrant(context, input)); return; }
          if (req.method === "DELETE" && route.startsWith("grants/")) { json(res, 200, customerSchemas.revokeGrant(context, decodeURIComponent(route.slice(7)))); return; }
          if (req.method === "POST" && route === "drafts") { json(res, 201, customerSchemas.saveDraft(context, input)); return; }
          if (req.method === "POST" && route === "preview") { json(res, 200, customerSchemas.preview(context, input)); return; }
          if (req.method === "POST" && route === "publish") { json(res, 201, customerSchemas.publish(context, input)); return; }
          if (req.method === "GET" && route === "field-catalog") { await deliver(200, customerSchemas.fieldCatalog(context)); return; }
          if (req.method === "GET" && route === "staff-targets") { await deliver(200, staffTargetListSchema.parse({ targets: approvedStaffTargets(context) })); return; }
          if (req.method === "GET" && route === "snapshot") { await deliver(200, customerSchemas.snapshot(context, readInput())); return; }
          if (req.method === "POST" && route === "query") { await deliver(200, customerSchemas.query(context, input)); return; }
          if (route === "export" && (req.method === "GET" || req.method === "POST")) { await deliver(200, customerSchemas.export(context, req.method === "GET" ? readInput() : input)); return; }
          if (route === "tool" && req.method === "POST") { await deliver(200, customerSchemas.tool(context, input)); return; }
          if (route === "edits" && req.method === "POST") {
            const receipt = customerSchemas.edit(context, input, request => {
              const clientAttribution = admitCurrentNaming(credential, workspaceId, naming!);
              if (clientAttribution) operationalAttribution.save("customer-edit", context.readContext.tenantId, { contractVersion: 1, operationId: request.operationId,
                tenantId: context.readContext.tenantId, workspaceId, actorId: context.readContext.actorId, ...(request.scope.runId ? { runId: request.scope.runId } : {}), clientAttribution });
            });
            await deliver(201, receipt); return;
          }
          const attributionRoute = route.match(/^receipts\/([^/]+)\/client-attribution$/);
          if (attributionRoute && req.method === "GET") {
            const operationId = decodeURIComponent(attributionRoute[1]!), receipt = customerSchemas.receipt(context, operationId);
            await deliver(200, operationClientAttributionSchema.parse(operationalAttribution.read("customer-edit", context.readContext.tenantId, context.readContext.actorId, operationId) ?? {
              contractVersion: 1, operationId, tenantId: context.readContext.tenantId, workspaceId, actorId: context.readContext.actorId,
              ...(receipt.scope.runId ? { runId: receipt.scope.runId } : {}), clientAttribution: null,
            })); return;
          }
          if (route.startsWith("receipts/") && req.method === "GET") { await deliver(200, customerSchemas.receipt(context, decodeURIComponent(route.slice(9)))); return; }
          if (route === "events" && req.method === "GET") { await customerSchemas.stream(req, res, { ...context, revalidate }, readInput()); return; }
          throw new HttpError(404, "NOT_FOUND", "This customer schema endpoint is unavailable.");
        }
        const localOriginal = path.match(/^\/api\/v1\/app\/operations\/originals\/customer-fields\/workspaces\/([^/]+)\/operations\/([^/]+)(\/context)?$/);
        if (localOriginal && req.method === "GET") {
          const workspaceId = decodeURIComponent(localOriginal[1]!), operationId = decodeURIComponent(localOriginal[2]!);
          const context = schemaApplication.consumerContext(credential, workspaceId, url);
          const result = localOriginal[3] ? schemaApplication.originalContext(context, operationId) : customerSchemas.original(context, operationId);
          credential.current(); context.authorize(); json(res, 200, result); return;
        }
        const nativeParty = path.match(/^\/api\/v1\/app\/operations\/platform\/workspaces\/([^/]+)\/(party-operations(?:\/[^/]+(?:\/original)?)?|connections\/([^/]+)\/party-approval)$/);
        if (nativeParty) {
          const workspaceId = decodeURIComponent(nativeParty[1]!), route = nativeParty[2]!;
          const mutation = req.method === "POST";
          const capturedNaming = route === "party-operations" && mutation ? captureNaming(req, workspaceId, credential.reference.realm) : undefined;
          const admission = mutation || route === "party-operations/context" ? await productPlatform.admitFields(credential, workspaceId) : productPlatform.admitSourceOriginals(credential, workspaceId);
          if (admission.access.mode !== "connected") throw new HttpError(409, "CONNECTED_SOURCE_REQUIRED", "Select a connected workspace for controlled passenger requests.");
          const current = workspaceReadContext(admission.access, () => tenancy.access(workspaceId, credential.current(), "read"));
          const revalidate = async () => {
            if ("view" in admission) await productPlatform!.revalidateFields(admission);
            else productPlatform!.revalidateSourceOriginals(admission);
            if (mutation) credential.assertMutation(req);
            current.authorize();
          };
          const context: IntegrationContext = { ...current, credential, revalidate,
            admitClient: capturedNaming ? (operationId, destinations) => {
              const clientAttribution = admitCurrentNaming(credential, workspaceId, capturedNaming);
              if (clientAttribution) operationalAttribution.save("connected", current.tenantId, { contractVersion: 1, operationId,
                tenantId: current.tenantId, workspaceId, actorId: current.actorId, clientAttribution, destinations });
            } : undefined,
          };
          const input = mutation ? await body(req) : undefined;
          await revalidate();
          const deliver = async (status: number, value: unknown) => { await revalidate(); json(res, status, value); };
          if (route === "party-operations/context" && req.method === "GET") {
            const selected = schemaApplication.consumerContext(credential, workspaceId, url), view = schemaApplication.view(selected);
            const result = partyActionContextSchema.parse({ installation: selected.installation, sourceGeneration: view.sourceGeneration,
              permissionRevision: view.permissionRevision, owners: integrations.partyOwners(context, selected.installation.namespace) });
            await revalidate(); schemaApplication.revalidate(selected, view); json(res, 200, result); return;
          }
          if (nativeParty[3] && mutation) {
            const connectionId = decodeURIComponent(nativeParty[3]), request = partyApprovalRequestSchema.parse(input);
            const installation = integrations.connectionInstallation(context, connectionId), selected = new URL(url);
            if (selected.searchParams.has("namespace") && selected.searchParams.get("namespace") !== installation.namespace) throw new HttpError(409, "VIEW_SCOPE_CHANGED", "The selected source installation does not match this approval.");
            selected.searchParams.set("namespace", installation.namespace);
            const schema = schemaApplication.context(credential, workspaceId, selected);
            if (schema.installation.environment !== installation.environment) throw new HttpError(409, "VIEW_SCOPE_CHANGED", "The source environment changed. Refresh before approval.");
            const permission = customerSchemas.permissionScope(schema, "source.actions.approve"), signature = canonical(permission);
            const intersection = (left: string[], right: string[]) => left.includes("*") ? right : right.includes("*") ? left : left.filter(value => right.includes(value));
            const approvalContext: IntegrationContext = { ...context, airlines: intersection(context.airlines, permission.airlines), stations: intersection(context.stations, permission.stations),
              capabilities: [...(context.capabilities ?? []), "source.actions.approve"], authorize: () => {
                context.authorize(); schema.authorize();
                if (canonical(customerSchemas.permissionScope(schema, "source.actions.approve")) !== signature) throw new HttpError(409, "VIEW_SCOPE_CHANGED", "Source approval authority changed. Refresh your scope.");
                return true;
              },
            };
            const result = partyApprovalSchema.parse(integrations.partyApprove(approvalContext, connectionId, request.action));
            await revalidate(); approvalContext.authorize(); json(res, 201, result); return;
          }
          if (route === "party-operations" && mutation) { await deliver(202, integrations.partySubmit(context, input)); return; }
          if (route === "party-operations" && req.method === "GET") {
            await deliver(200, integrations.partyList(context, { after: url.searchParams.get("after") ?? undefined, limit: url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : undefined })); return;
          }
          if (route.startsWith("party-operations/") && req.method === "GET") {
            const operationId = decodeURIComponent(route.split("/")[1]!);
            await deliver(200, route.endsWith("/original") ? partyOriginalResultSchema.parse(await integrations.partyOriginal(context, operationId)) : await integrations.partyGet(context, operationId)); return;
          }
          throw new HttpError(404, "NOT_FOUND", "This controlled passenger endpoint is unavailable.");
        }
        const sourceRoute = path.match(/^\/api\/v1\/app\/operations\/platform\/workspaces\/([^/]+)\/(connections(?:\/[^/]+(?:\/(?:comparison|update|test|preview|sync|activate|pause|rotate))?)?|snapshot|events|audit)$/);
        if (sourceRoute && (sourceRoute[2] !== "audit" || url.searchParams.get("purpose") !== "originals")) {
          const workspaceId = sourceRoute[1]!, route = sourceRoute[2]!;
          const admission = await productPlatform.admitSources(credential, workspaceId);
          if (admission.access.mode === "demo") throw new HttpError(409, "CONNECTED_SOURCE_REQUIRED", "This workspace uses the simulator. Select a connected or training workspace to administer sources.");
          const context = workspaceReadContext(admission.access, () => tenancy.access(workspaceId, credential.current(), "read"));
          const revalidate = async () => { await productPlatform!.revalidateSources(admission); if (req.method !== "GET") credential.assertMutation(req); context.authorize(); };
          await revalidate();
          if (await integrations.handle(req, res, { ...context, revalidate, sourceAdministrationOnly: true }, route, () => body(req))) return;
          throw new HttpError(404, "NOT_FOUND", "This source administration endpoint is unavailable.");
        }
        const sourceOriginalRoute = path.match(/^\/api\/v1\/app\/operations\/platform\/workspaces\/([^/]+)\/(commands|operations(?:\/[^/]+(?:\/(?:resume|original))?)?|diagnostics|export|retention|audit)$/);
        if (sourceOriginalRoute) {
          const workspaceId = sourceOriginalRoute[1]!, route = sourceOriginalRoute[2]!;
          const capturedNaming = route === "commands" && req.method === "POST" ? captureNaming(req, workspaceId, credential.reference.realm) : undefined;
          const admission = route === "commands" ? await productPlatform.admitSources(credential, workspaceId) : productPlatform.admitSourceOriginals(credential, workspaceId);
          if (admission.access.mode !== "connected") throw new HttpError(409, "CONNECTED_SOURCE_REQUIRED", "Select a connected workspace for external original requests.");
          const context = workspaceReadContext(admission.access, () => tenancy.access(workspaceId, credential.current(), "read"));
          const revalidate = async () => {
            if ("view" in admission) await productPlatform!.revalidateSources(admission);
            else productPlatform!.revalidateSourceOriginals(admission);
            if (req.method !== "GET") credential.assertMutation(req);
            context.authorize();
          };
          await revalidate();
          const originalContext: IntegrationContext = { ...context, credential, revalidate,
            admitClient: capturedNaming ? (operationId, destinations) => {
              const clientAttribution = admitCurrentNaming(credential, workspaceId, capturedNaming);
              if (clientAttribution) operationalAttribution.save("connected", context.tenantId, { contractVersion: 1, operationId,
                tenantId: context.tenantId, workspaceId, actorId: context.actorId, clientAttribution, destinations });
            } : undefined,
          };
          if (await integrations.handle(req, res, originalContext, route, async () => { const input = await body(req); await revalidate(); return input; })) return;
          throw new HttpError(404, "NOT_FOUND", "This source original endpoint is unavailable.");
        }
        const nativeNaming = path.match(/^\/api\/v1\/app\/operations\/platform\/workspaces\/([^/]+)\/client-naming(?:\/(.*))?$/);
        if (nativeNaming) {
          const workspaceId = decodeURIComponent(nativeNaming[1]!), route = nativeNaming[2] ?? "";
          const reference = namingBrowserCookie(req, workspaceId, credential.reference.realm);
          const setReference = (id: string) => { if (!reference) res.setHeader("Set-Cookie", `${namingBrowserCookieName(workspaceId, credential.reference.realm)}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${config.secureCookies || origin.startsWith("https:") ? "; Secure" : ""}`); };
          // Current binding and exact original lookup outlive registry UI rollout.
          if (req.method === "GET" && route === "current") {
            const result = namingApplication.current(credential, workspaceId, reference);
            credential.current(); namingApplication.context(credential, workspaceId).authorize(); setReference(result.reference.browserReferenceId);
            json(res, 200, result); return;
          }
          if (req.method === "GET" && route === "browser-reference") {
            const result = namingApplication.reference(credential, workspaceId, reference);
            credential.current(); namingApplication.context(credential, workspaceId).authorize(); setReference(result.browserReferenceId);
            json(res, 200, result); return;
          }
          if (req.method === "GET" && route.startsWith("associations/")) {
            const result = namingApplication.association(credential, workspaceId, decodeURIComponent(route.slice(13)));
            credential.current(); namingApplication.context(credential, workspaceId).authorize(); json(res, 200, result); return;
          }
          if (req.method === "GET" && route.startsWith("operations/")) {
            const operationId = decodeURIComponent(route.slice(11));
            const result = url.searchParams.get("original") === "1" ? namingApplication.original(credential, workspaceId, operationId) : namingApplication.receipt(credential, workspaceId, operationId);
            credential.current(); namingApplication.context(credential, workspaceId).authorize(); json(res, 200, result); return;
          }
          if (req.method === "POST" && route === "browser-reference/reset") {
            await body(req); credential.assertMutation(req);
            const result = namingApplication.resetReference(credential, workspaceId, reference);
            credential.current(); namingApplication.context(credential, workspaceId).authorize();
            res.setHeader("Set-Cookie", `${namingBrowserCookieName(workspaceId, credential.reference.realm)}=${result.browserReferenceId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${config.secureCookies || origin.startsWith("https:") ? "; Secure" : ""}`);
            json(res, 200, result); return;
          }
          const admission = await productPlatform.admitNaming(credential, workspaceId);
          if (req.method === "GET" && route === "") {
            const result = namingApplication.read(credential, workspaceId);
            await productPlatform.revalidateNaming(admission); credential.current(); json(res, 200, result); return;
          }
          if (req.method === "POST") {
            const input = await body(req);
            await productPlatform.revalidateNaming(admission); credential.assertMutation(req);
            const result = namingApplication.mutate(credential, workspaceId, route, input, reference);
            await productPlatform.revalidateNaming(admission); credential.current(); json(res, 201, result); return;
          }
          throw new HttpError(404, "NOT_FOUND", "This naming route was not found.");
        }
        if (path === "/api/v1/app/operations/environments" && req.method === "GET") {
          if (credential.reference.realm !== "product") throw new HttpError(403, "NAMED_ENVIRONMENT_REQUIRED", "Named environment selection requires a current employee credential.");
          const workspaceId = url.searchParams.get("workspaceId");
          const result = syntheticEnvironments.listForActor(credential.current()).filter(environment => !workspaceId || environment.workspaceId === workspaceId);
          for (const environment of result) { const admission = await productPlatform.admitOperating(credential, environment.workspaceId); await productPlatform.revalidateOperating(admission); }
          const current = syntheticEnvironments.listForActor(credential.current()).filter(environment => !workspaceId || environment.workspaceId === workspaceId);
          if (canonical(current) !== canonical(result)) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Environment visibility changed. Refresh before selecting an execution.");
          json(res, 200, syntheticEnvironmentsSchema.parse({ environments: result })); return;
        }
        const environmentHealth = path.match(/^\/api\/v1\/app\/operations\/environments\/([^/]+)\/(health|generation-plan)$/);
        const restoreAction = path.match(/^\/api\/v1\/app\/operations\/environments\/([^/]+)\/restore\/(verify|resume)$/);
        if (restoreAction && req.method === "POST") {
          const environmentId=restoreAction[1]!,environment=syntheticEnvironments.environment(environmentId);
          deploymentOperators.require(credential);tenancy.access(environment.workspaceId,credential.current(),"admin");
          const admission=await productPlatform.admitAdministration(credential);
          const input=await body(req);await productPlatform.revalidateAdministration(admission);credential.assertMutation(req);
          json(res,200,environmentRestore.execute(environmentId,restoreAction[2] as "verify"|"resume",credential,input));return;
        }
        if (environmentHealth && req.method === "GET") {
          if (credential.reference.realm !== "product") throw new HttpError(403, "NAMED_ENVIRONMENT_REQUIRED", "Named environment health requires a current employee credential.");
          const environmentId = environmentHealth[1]!, runId = url.searchParams.get("runId");
          if (!runId) throw new HttpError(422, "RUN_SELECTION_REQUIRED", "Inspect an exact selected execution.");
          const environment = syntheticEnvironments.authority(environmentId, credential.current()).environment;
          if(environmentHealth[2]==="generation-plan")tenancy.runAccess(runId,credential.current());
          const stamp = operatingApplication.scopeStamp(credential, runId);
          const admission = await productPlatform.admitOperating(credential, environment.workspaceId);
          await productPlatform.revalidateOperating(admission);
          if (stamp !== operatingApplication.scopeStamp(credential, runId)) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "The environment authority changed. Refresh before continuing.");
          if(environmentHealth[2]==="generation-plan") { tenancy.runAccess(runId,credential.current()); syntheticEnvironments.health(environmentId,runId,authority,schedulerFailures.has(runId)); const after=url.searchParams.get("afterNamespace");if(after!==null&&(!/^[1-9][0-9]*$/.test(after)||!Number.isSafeInteger(Number(after))))throw new HttpError(400,"INVALID_CURSOR","Use a positive admission namespace."); json(res,200,syntheticEnvironments.timetable.plan(environmentId,runId,after===null?undefined:Number(after),tenancy.runAccess(runId,credential.current()))); return; }
          json(res, 200, environmentHealthSchema.parse(syntheticEnvironments.health(environmentId, runId, authority, schedulerFailures.has(runId)))); return;
        }
        const environmentSelect = path.match(/^\/api\/v1\/app\/operations\/environments\/([^/]+)\/select$/);
        if (environmentSelect && req.method === "POST") {
          if (credential.reference.realm !== "product") throw new HttpError(403, "NAMED_ENVIRONMENT_REQUIRED", "Named environment selection requires a current employee credential.");
          const environmentId = environmentSelect[1]!, environment = syntheticEnvironments.environment(environmentId);
          const witness = () => { const current = syntheticEnvironments.authority(environmentId, credential.current()); return canonical({ participationVersion: current.participationVersion, participation: current.participation, role: current.role, runId: current.environment.lifecycle === "autonomous" ? current.environment.currentRunId : null, generation: current.environment.lifecycle === "autonomous" ? current.environment.generation : null }); };
          const captured = witness();
          const admission = await productPlatform.admitOperating(credential, environment.workspaceId), input = await body(req);
          await productPlatform.revalidateOperating(admission); credential.assertMutation(req);
          if (witness() !== captured) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Environment participation or binding changed. Refresh the exact selection.");
          const selected = syntheticEnvironments.select(environmentId, credential.current(), typeof input.runId === "string" ? input.runId : undefined);
          operatingApplication.membership(credential, selected.runId); json(res, 200, environmentSelectionSchema.parse(selected)); return;
        }
        const originalRoute=path.match(/^\/api\/v1\/app\/operations\/originals\/runs\/([^/]+)\/operations\/([^/]+)$/);
        if(originalRoute&&req.method==="GET"){
          // Exact recovery validates current run authority independently of UI rollout.
          json(res,200,operatingApplication.original(credential,originalRoute[1]!,originalRoute[2]!));return;
        }
        const nativeScanner = path.match(/^\/api\/v1\/app\/operations\/runs\/([^/]+)\/scanner\/(.+)$/);
        if (nativeScanner) {
          operatingApplication.currentAccess(credential, nativeScanner[1]!);
          activity(nativeScanner[1]!);
          await scannerHttp(req, res, url, nativeScanner[1]!, nativeScanner[2]!, credential); return;
        }
        if (path === "/api/v1/app/operations/lab/runs" && req.method === "GET") {
          const workspaceId = url.searchParams.get("workspaceId");
          if (!workspaceId) throw new HttpError(403, "WORKSPACE_SCOPE_REQUIRED", "Select an explicit workspace.");
          const admission = await productPlatform.admitLab(credential, workspaceId);
          const result = operatingApplication.list(credential, workspaceId);
          await productPlatform.revalidateOperating(admission);
          json(res, 200, { runs: result.runs.filter(run => run.role === "facilitator" || demoOperations && run.role === "visitor-agent") }); return;
        }
        if (path === "/api/v1/app/operations/lab/runs" && req.method === "POST") {
          const input = await body(req);
          if (typeof input.workspaceId !== "string") throw new HttpError(403, "WORKSPACE_SCOPE_REQUIRED", "Select your explicitly granted workspace.");
          const admission = await productPlatform.admitLab(credential, input.workspaceId);
          credential.assertMutation(req);
          const result = operatingApplication.create(credential, input);
          await productPlatform.revalidateOperating(admission);
          const role = operatingApplication.membership(credential, result.runId);
          if (role !== "facilitator" && !(demoOperations && role === "visitor-agent")) throw new HttpError(403, "FACILITATOR_REQUIRED", "Your current run membership cannot control this Lab.");
          json(res, 201, result); return;
        }
        const labRoute = path.match(/^\/api\/v1\/app\/operations\/lab\/runs\/([^/]+)\/(.+)$/);
        if (labRoute) {
          const runId = labRoute[1]!, route = labRoute[2]!;
          if (!labRunRoute(req.method ?? "GET", route)) throw new HttpError(404, "NOT_FOUND", "This Lab endpoint is unavailable.");
          const context = operatingApplication.context(credential, runId);
          const stamp = operatingApplication.scopeStamp(credential, runId);
          const admission = await productPlatform.admitLab(credential, context.workspaceId);
          const currentScope = () => {
            const role = operatingApplication.membership(credential, runId);
            if (role !== "facilitator" && !(demoOperations && role === "visitor-agent" && !labResourceRoute(req.method ?? "GET", route))) throw new HttpError(403, "FACILITATOR_REQUIRED", "Your current run membership cannot control this Lab.");
            if (operatingApplication.scopeStamp(credential, runId) !== stamp) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "The original run scope changed. Refresh before continuing.");
          };
          currentScope();
          const revalidate = async () => { await productPlatform!.revalidateOperating(admission); currentScope(); };
          const admitCommand = async (command: CommandName) => {
            if (!labCommandNames.includes(command)) throw new HttpError(403, "LAB_COMMAND_REQUIRED", "This action belongs to its operating task.");
            if (operatingApplication.membership(credential, runId) !== "facilitator" && !["pause", "resume", "setSpeed", "step", "advance", "reset"].includes(command)) throw new HttpError(403, "FACILITATOR_REQUIRED", "This control requires a current facilitator.");
            await revalidate(); return revalidate;
          };
          const admitPurpose = async (moduleId: OperatingModuleId) => {
            const purposeAdmission = await productPlatform!.admitOperating(credential, context.workspaceId, moduleId);
            await revalidate();
            return async () => { await revalidate(); await productPlatform!.revalidateOperating(purposeAdmission); currentScope(); };
          };
          await operatingHttp(req, res, url, path.replace("/api/v1/app/operations/lab", "/api/v1"), credential, revalidate, admitCommand, admitPurpose); return;
        }
        if(path==="/api/v1/app/operations/runs"&&req.method==="GET"){
          const workspaceId=url.searchParams.get("workspaceId");if(!workspaceId)throw new HttpError(403,"WORKSPACE_SCOPE_REQUIRED","Select an explicit workspace.");
          const admission=await productPlatform.admitOperating(credential,workspaceId);const result=operatingApplication.list(credential,workspaceId);await productPlatform.revalidateOperating(admission);json(res,200,result);return;
        }
        if (path === "/api/v1/app/operations/runs" && req.method === "POST") {
          const input = await body(req);
          if (typeof input.workspaceId !== "string") throw new HttpError(403, "WORKSPACE_SCOPE_REQUIRED", "Select your explicitly granted workspace.");
          const admission = await productPlatform.admitHome(credential, input.workspaceId);
          credential.assertMutation(req);
          const result = operatingApplication.create(credential, input);
          await productPlatform.revalidateHome(admission);
          operatingApplication.membership(credential, result.runId);
          json(res, 201, result); return;
        }
        if (path.startsWith("/api/v1/app/operations/runs/") || path === "/api/v1/app/operations/invitations/redeem") {
          const runId=path.match(/^\/api\/v1\/app\/operations\/runs\/([^/]+)/)?.[1];
          let workspaceId: string;
          if(runId) workspaceId=operatingApplication.context(credential,runId).workspaceId;
          else {
            // A bounded native invitation is consumed by the shared adapter after its own body admission.
            const input=await body(req); const row=store.get("SELECT run_id FROM invitations WHERE token_hash=?",digest(String(input.token)));
            if(!row) throw new HttpError(422,"INVITATION_INVALID","The invitation expired or was already used.");
            workspaceId=tenancy.runAccess(row.run_id,credential.current()).id;
            const admission=await productPlatform.admitHome(credential,workspaceId);credential.assertMutation(req);
            const joined=operatingApplication.redeem(credential,String(input.token));await productPlatform.revalidateHome(admission);json(res,200,joined);return;
          }
          const stamp=operatingApplication.scopeStamp(credential,runId!),admission=await productPlatform.admitOperating(credential,workspaceId);
          const route = path.slice(("/api/v1/app/operations/runs/" + runId + "/").length);
          const resourceLabAdmission = labResourceRoute(req.method ?? "GET", route) ? await productPlatform.admitLab(credential, workspaceId) : null;
          const currentScope=()=>{if(operatingApplication.scopeStamp(credential,runId!)!==stamp)throw new HttpError(409,"VIEW_REPLACEMENT_REQUIRED","The original run scope changed. Refresh before continuing.");};
          const currentFacilitator = () => { if (operatingApplication.membership(credential, runId!) !== "facilitator") throw new HttpError(403, "FACILITATOR_REQUIRED", "Your current run membership cannot control this Lab."); };
          const currentClockOperator = (command: CommandName) => { if (!(demoOperations && operatingApplication.membership(credential, runId!) === "visitor-agent" && ["pause", "resume", "setSpeed", "step", "advance", "reset"].includes(command))) currentFacilitator(); };
          if (resourceLabAdmission) { currentScope(); currentFacilitator(); }
          const revalidate=async()=>{await productPlatform!.revalidateOperating(admission);if(resourceLabAdmission){await productPlatform!.revalidateOperating(resourceLabAdmission);currentFacilitator();}currentScope();};
          const admitPurpose=async(moduleId:OperatingModuleId)=>{
            const purposeAdmission=admission.view.module.id===moduleId?admission:await productPlatform!.admitOperating(credential,workspaceId,moduleId);
            currentScope();
            return async()=>{await productPlatform!.revalidateOperating(purposeAdmission);currentScope();};
          };
          const admitCommand=async(command:CommandName)=>{
            const guard=await admitPurpose(
              ["checkIn","assignSeat","resolveHold","acceptBag","printDocument","reprintDocument"].includes(command)?"passenger-desk":["bindReader","acknowledgeReadiness","startBoarding","pauseBoarding","boardPassenger","closeoutFlight"].includes(command)?"gate":"home",
            );
            const commandLabAdmission = labCommandNames.includes(command) ? await productPlatform!.admitLab(credential, workspaceId) : null;
            if (commandLabAdmission) currentClockOperator(command);
            currentScope();
            return async()=>{await guard();if(commandLabAdmission){await productPlatform!.revalidateOperating(commandLabAdmission);currentClockOperator(command);}currentScope();};
          };
          await operatingHttp(req,res,url,path.replace("/api/v1/app/operations","/api/v1"),credential,revalidate,admitCommand,admitPurpose);return;
        }
        if (!path.startsWith("/api/v1/app/operations/platform/")) throw new HttpError(404, "NOT_FOUND", "This application endpoint is unavailable.");
        if (!productPlatform) throw new HttpError(503, "PRODUCT_IDENTITY_DISABLED", "Application sign-in is not configured.");
        if (path === "/api/v1/app/operations/platform/invitations/admission" && req.method === "GET") {
          json(res, 200, (await productPlatform.admitInvitation(credential)).view); return;
        }
        if (path === "/api/v1/app/operations/platform/invitations/redeem" && req.method === "POST") {
          const invitation = await productPlatform.admitInvitation(credential), input = await body(req);
          await productPlatform.revalidateInvitation(invitation); credential.assertMutation(req);
          json(res, 200, platformApplication.redeem(credential, String(input.token ?? ""))); return;
        }
        const admission = await productPlatform.admitAdministration(credential);
        const agentTaskRoute = path.match(/^\/api\/v1\/app\/operations\/platform\/agent-tasks(?:\/([^/]+)(?:\/(answer|approve|execute|stop))?)?$/);
        const agentRecovery = path.match(/^\/api\/v1\/app\/operations\/platform\/agent-requests\/([^/]+)$/);
        if (path === "/api/v1/app/operations/platform/agent-catalog" || agentTaskRoute || agentRecovery) {
          if (!administrationAgent || credential.reference.realm !== "product") throw new HttpError(403, "AGENT_NAMED_ACCOUNT_REQUIRED", "A named account and explicit AI authority are required.");
          if (path.endsWith("/agent-catalog") && req.method === "GET") { json(res, 200, await administrationAgent.catalog(credential, agentTarget(url))); return; }
          if (agentRecovery && req.method === "GET") { json(res, 200, await administrationAgent.recover(credential, agentPathId(agentRecovery[1]!))); return; }
          const taskId = agentTaskRoute?.[1], action = agentTaskRoute?.[2];
          if (agentTaskRoute && req.method === "GET" && !action) { json(res, 200, taskId ? await administrationAgent.view(credential, agentPathId(taskId)) : await administrationAgent.list(credential)); return; }
          if (agentTaskRoute && req.method === "POST" && (!taskId || action)) {
            credential.assertMutation(req);
            const raw = await body(req, 16_384), schema = !taskId ? administrationTaskCreateSchema : action === "answer" ? administrationTaskAnswerSchema : action === "approve" ? administrationTaskApproveSchema : action === "execute" ? administrationTaskExecuteSchema : administrationTaskStopSchema;
            const parsed = schema.safeParse(raw);
            if (!parsed.success) throw new HttpError(400, "AGENT_INPUT_INVALID", "Send a valid Administration task request.");
            const input = parsed.data, requestKey = req.headers["idempotency-key"];
            if (requestKey !== undefined && (!("requestId" in input) || requestKey !== input.requestId)) throw new HttpError(400, "AGENT_INPUT_INVALID", "Idempotency-Key must match the task requestId.");
            const revalidate = async () => { await productPlatform!.revalidateAdministration(admission); credential.assertMutation(req); };
            await revalidate();
            const id = taskId && agentPathId(taskId);
            const result = !id ? await administrationAgent.create(credential, input, revalidate) : action === "answer" ? await administrationAgent.answer(credential, id, input)
              : action === "approve" ? await administrationAgent.approve(credential, id, input) : action === "execute" ? await administrationAgent.execute(credential, id, input) : await administrationAgent.stop(credential, id, input);
            credential.current(); json(res, !id ? 201 : 200, result); return;
          }
          throw new HttpError(404, "NOT_FOUND", "This agent task endpoint is unavailable.");
        }
        if (credential.reference.realm === "product" && !config.legacyAdministrationTestMode && req.method !== "GET")
          throw new HttpError(409, "AGENT_WORKFLOW_REQUIRED", "Ask the Administration agent to plan and execute configuration changes.");
        const accountsRoute = path.match(/^\/api\/v1\/app\/operations\/platform\/accounts(?:\/(audit|[^/]+))?$/);
        const tenantAccountsRoute = path.match(/^\/api\/v1\/app\/operations\/platform\/tenants\/([^/]+)\/accounts$/);
        if (accountsRoute || tenantAccountsRoute) {
          if (!accountAdministration) throw new HttpError(503, "PRODUCT_IDENTITY_DISABLED", "Application sign-in is not configured.");
          res.setHeader("Cache-Control", "no-store");
          const target = accountsRoute?.[1];
          if (req.method === "GET" && (!target || target === "audit")) {
            const result = target === "audit" ? accountAdministration.history(credential)
              : accountAdministration.list(credential, Object.fromEntries(url.searchParams), tenantAccountsRoute?.[1]);
            json(res, 200, result); return;
          }
          if (req.method === "POST" && accountsRoute && target !== "audit") {
            accountAdministration.requireOperator(credential); credential.assertMutation(req);
            const input = await body(req, 4096);
            const revalidate = async () => {
              await productPlatform!.revalidateAdministration(admission);
              accountAdministration.requireOperator(credential); credential.assertMutation(req);
            };
            await revalidate();
            const result = target ? await accountAdministration.lifecycle(credential, target, input, revalidate)
              : await accountAdministration.create(credential, input, revalidate);
            json(res, target ? 200 : 201, result); return;
          }
          throw new HttpError(404, "NOT_FOUND", "This application endpoint is unavailable.");
        }
        if (path === "/api/v1/app/operations/platform/admission" && req.method === "GET") {
          json(res, 200, admission.view); return;
        }
        if (path === "/api/v1/app/operations/platform/view" && req.method === "GET") {
          const context = platformApplication.context(credential);
          // Native administration presents actual customer scopes. Public Demo stays in explicit entry.
          json(res, 200, demoOperations ? { ...context, deploymentMode: tenancy.deployment.mode,
            tenants: context.tenants.filter(tenant => tenant.role !== "visitor"),
            workspaces: context.workspaces.filter(workspace => workspace.id !== DEMO_WORKSPACE) } : context); return;
        }
        if (path === "/api/v1/app/operations/platform/tenants" && req.method === "POST") {
          const input = await body(req);
          await productPlatform.revalidateAdministration(admission);
          credential.assertMutation(req);
          json(res, 201, platformApplication.createTenant(credential, input)); return;
        }
        if (path === "/api/v1/app/operations/platform/operator-audit" && req.method === "GET") {
          json(res, 200, platformApplication.operatorAudit(credential)); return;
        }
        const nativeTenant = path.match(/^\/api\/v1\/app\/operations\/platform\/tenants\/([^/]+)\/(workspaces|memberships|audit)(?:\/([^/]+))?$/);
        if (nativeTenant) {
          const tenantId = nativeTenant[1]!, route = nativeTenant[2]!, target = nativeTenant[3];
          if (req.method === "GET" && !target) {
            const result = route === "workspaces" ? platformApplication.tenantWorkspaces(credential, tenantId)
              : route === "memberships" ? platformApplication.memberships(credential, tenantId) : platformApplication.tenantAudit(credential, tenantId);
            json(res, 200, result); return;
          }
          if (req.method === "POST" && !target && route !== "audit") {
            const input = await body(req);
            await productPlatform.revalidateAdministration(admission); credential.assertMutation(req);
            const result = route === "workspaces" ? platformApplication.createWorkspace(credential, tenantId, input) : platformApplication.setMembership(credential, tenantId, input);
            json(res, 201, result); return;
          }
          if (req.method === "DELETE" && route === "memberships" && target) {
            await productPlatform.revalidateAdministration(admission); credential.assertMutation(req);
            json(res, 200, platformApplication.revokeMembership(credential, tenantId, target)); return;
          }
        }
        const nativeWorkspace = path.match(/^\/api\/v1\/app\/operations\/platform\/workspaces\/([^/]+)(?:\/(grants|invitations|capability-catalog)(?:\/([^/]+))?)?$/);
        if (nativeWorkspace) {
          const workspaceId = nativeWorkspace[1]!, route = nativeWorkspace[2] ?? "", target = nativeWorkspace[3];
          if (req.method === "GET" && !target && route !== "invitations") {
            const result = route === "grants" ? platformApplication.grants(credential, workspaceId)
              : route === "capability-catalog" ? platformApplication.capabilityCatalog(credential, workspaceId) : platformApplication.workspace(credential, workspaceId);
            json(res, 200, result); return;
          }
          if (req.method === "POST" && (route === "grants" || route === "invitations") && !target) {
            const input = await body(req);
            await productPlatform.revalidateAdministration(admission); credential.assertMutation(req);
            json(res, 201, route === "grants" ? platformApplication.setGrant(credential, workspaceId, input) : platformApplication.invite(credential, workspaceId, input)); return;
          }
          if (req.method === "DELETE" && route === "grants" && target) {
            await productPlatform.revalidateAdministration(admission); credential.assertMutation(req);
            json(res, 200, platformApplication.revokeGrant(credential, workspaceId, target)); return;
          }
        }
        throw new HttpError(404, "NOT_FOUND", "This application endpoint is unavailable.");
      }
      if (path === "/api/v1/app/bootstrap" && req.method === "GET") {
        if (!productPlatform) throw new HttpError(503, "PRODUCT_IDENTITY_DISABLED", "Application sign-in is not configured.");
        json(res, 200, await productPlatform.bootstrap(req));
        return;
      }
      const productModule = path.match(/^\/api\/v1\/app\/workspaces\/([^/]+)\/modules\/([^/]+)$/);
      if (productModule && req.method === "GET") {
        if (!productPlatform) throw new HttpError(503, "PRODUCT_IDENTITY_DISABLED", "Application sign-in is not configured.");
        json(res, 200, await productPlatform.module(req, productModule[1]!, productModule[2]!));
        return;
      }
      if (path === "/api/v1/app/session" && req.method === "GET") {
        if (!productIdentity) throw new HttpError(503, "PRODUCT_IDENTITY_DISABLED", "Application sign-in is not configured.");
        json(res, 200, productIdentity.view(await productIdentity.admit(req)));
        return;
      }
      const productStation = path.match(/^\/api\/v1\/(app|demo)\/workspaces\/([^/]+)\/(station-board(?:\/context|\/runs|\/flights\/[^/]+)?)$/);
      if (productStation && req.method === "GET") {
        const credential = productStation[1] === "demo" ? credentials.legacy(auth(req)) : await credentials.product(req);
        const exactRunId = url.searchParams.get("runId"), environmentStamp = exactRunId ? canonical(syntheticEnvironments.stamp(exactRunId, credential.current())) : null;
        const admission = await productPlatform.admitStation(credential, productStation[2]!);
        if (exactRunId && canonical(syntheticEnvironments.stamp(exactRunId, credential.current())) !== environmentStamp) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Environment participation changed. Refresh the exact Station context.");
        // Finish all awaited policy work before capturing current source/run facts.
        // Station projection is synchronous; no stale capture crosses a flag await.
        const current = () => tenancy.access(admission.access.id, credential.current(), "read");
        const ctx = workspaceReadContext(admission.access, current), route = productStation[3]!;
        if (route === "station-board/runs") {
          const result = stationRuns.list(credential, admission.access.id);
          ctx.authorize(); json(res, 200, result); return;
        }
        const runId = url.searchParams.get("runId") ?? undefined;
        if (admission.access.mode !== "connected" && !runId) throw new HttpError(422, "RUN_SELECTION_REQUIRED", "Choose an explicitly assigned emulator run.");
        if (runId) stationRuns.authorize(runId, credential, admission.access.id);
        const run = runId ? authority.snapshot(runId) : undefined;
        const servicing = runId ? stationServicing(runId, credential) : { gate: false, lobby: false };
        const source = stationSource(ctx, run, run ? undefined : integrations.stationSource(ctx), now(), servicing);
        const result = stationRead(route, ctx, source, url);
        ctx.authorize();
        if (runId) stationRuns.authorize(runId, credential, admission.access.id);
        json(res, 200, result); return;
      }
      if (path.startsWith("/api/v1/demo/")) throw new HttpError(404, "NOT_FOUND", "This demo endpoint is unavailable.");
      if (path.startsWith("/api/v1/app/")) throw new HttpError(404, "NOT_FOUND", "This application endpoint is unavailable.");
      if (path === "/api/v1/session" && req.method === "GET") {
        let s = session(req);
        if (!s) {
          const token = opaque();
          s = {
            token_hash: digest(token),
            actor_id: randomUUID(),
            csrf: opaque(),
            staff: 0,
            expires: now() + 7 * 86400000,
          };
          store.run(
            "INSERT INTO sessions VALUES(?,?,?,?,?,?)",
            s.token_hash,
            s.actor_id,
            s.csrf,
            s.staff,
            now(),
            s.expires,
          );
          res.setHeader(
            "Set-Cookie",
            `ops_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${config.secureCookies || origin.startsWith("https:") ? "; Secure" : ""}`,
          );
        }
        json(res, 200, sessionView(s));
        return;
      }
      if (closing)
        throw new HttpError(
          503,
          "SERVICE_STOPPING",
          "The service is pausing runs for shutdown.",
        );
      if (!path.startsWith("/api/")) {
        serveUi(req, res, path, { legacy: config.staticDir, platform: config.platformStaticDir });
        return;
      }
      const callback = path.match(/^\/api\/v1\/source-callbacks\/([a-zA-Z0-9_-]{1,160})$/);
      if (callback && req.method === "POST") {
        const registered = store.get("SELECT tenant_id FROM source_connections WHERE id=?", callback[1]!);
        if (registered) tenancy.requireTenant(registered.tenant_id);
        const raw = await callbackBody(req);
        await integrations.handleCallback(callback[1]!, req, res, raw);
        return;
      }
      const s = auth(req);
      if (req.method !== "GET") mutate(req, s);
      const legacyLocalOriginal = path.match(/^\/api\/v1\/originals\/customer-fields\/workspaces\/([^/]+)\/operations\/([^/]+)(\/context)?$/);
      if (legacyLocalOriginal && req.method === "GET") {
        const credential = credentials.legacy(s), workspaceId = decodeURIComponent(legacyLocalOriginal[1]!), operationId = decodeURIComponent(legacyLocalOriginal[2]!);
        const context = schemaApplication.consumerContext(credential, workspaceId, url);
        const result = legacyLocalOriginal[3] ? schemaApplication.originalContext(context, operationId) : customerSchemas.original(context, operationId);
        credential.current(); context.authorize(); json(res, 200, result); return;
      }
      if (path === "/api/v1/session/signout" && req.method === "POST") {
        store.transaction(() => {
          scanner.revokeCredential(credentials.legacy(s).reference);
          store.run("DELETE FROM sessions WHERE token_hash=?", s.token_hash);
        });
        scanner.revalidate();
        res.setHeader("Set-Cookie", `ops_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${config.secureCookies || origin.startsWith("https:") ? "; Secure" : ""}`);
        json(res, 200, { status: "signed-out" });
        return;
      }
      if (path === "/api/v1/session/staff" && req.method === "POST") {
        const hash =
          config.staffPasswordHash ?? process.env.OPS_STAFF_PASSWORD_HASH;
        if (!hash)
          throw new HttpError(
            403,
            "STAFF_DISABLED",
            "Staff sign-in is not configured.",
          );
        const admission = digest(req.socket.remoteAddress ?? "local");
        store.run("DELETE FROM login_attempts WHERE created<?", now() - 900000);
        if (
          store.all(
            "SELECT created FROM login_attempts WHERE admission_key=?",
            admission,
          ).length >= 5
        )
          throw new HttpError(
            429,
            "LOGIN_RATE_LIMIT",
            "Wait 15 minutes before trying staff sign-in again.",
          );
        store.run("INSERT INTO login_attempts VALUES(?,?)", admission, now());
        const b = await body(req);
        auth(req);
        if (
          typeof b.password !== "string" ||
          b.password.length > 1024 ||
          !verifyStaffPassword(b.password, hash)
        )
          throw new HttpError(
            401,
            "STAFF_CREDENTIAL_INVALID",
            "The staff credential did not match.",
          );
        store.run("UPDATE sessions SET staff=1 WHERE actor_id=?", s.actor_id);
        s.staff = 1;
        tenancy.bootstrapOperator(s);
        json(res, 200, sessionView(s));
        return;
      }
      if (path === "/api/v1/platform/context" && req.method === "GET") {
        json(res, 200, platformContext(s));
        return;
      }
      if (path === "/api/v1/platform/tenants" && req.method === "POST") {
        const credential = credentials.legacy(s);
        const input = await body(req);
        credential.assertMutation(req);
        json(res, 201, platformApplication.createTenant(credential, input));
        return;
      }
      if (
        path === "/api/v1/platform/invitations/redeem" &&
        req.method === "POST"
      ) {
        const input = await body(req);
        auth(req);
        json(res, 200, platformApplication.redeem(credentials.legacy(s), String(input.token ?? "")));
        return;
      }
      const tenantRoute = path.match(
        /^\/api\/v1\/platform\/tenants\/([^/]+)(?:\/(.*))?$/,
      );
      if (tenantRoute) {
        const tenantId = tenantRoute[1]!,
          route = tenantRoute[2] ?? "";
        tenancy.requireAdmin(tenantId, s.actor_id);
        if (route === "workspaces" && req.method === "POST") {
          const input = await body(req);
          auth(req);
          json(res, 201, platformApplication.createWorkspace(credentials.legacy(s), tenantId, input));
          return;
        }
        if (route === "workspaces" && req.method === "GET") {
          json(res, 200, platformApplication.tenantWorkspaces(credentials.legacy(s), tenantId));
          return;
        }
        if (route === "memberships" && req.method === "POST") {
          const input = await body(req);
          auth(req);
          json(res, 201, platformApplication.setMembership(credentials.legacy(s), tenantId, input));
          return;
        }
        if (route === "memberships" && req.method === "GET") {
          json(res, 200, platformApplication.memberships(credentials.legacy(s), tenantId));
          return;
        }
        if (route.startsWith("memberships/") && req.method === "DELETE") {
          json(res, 200, platformApplication.revokeMembership(credentials.legacy(s), tenantId, route.split("/")[1]!));
          return;
        }
        if (route === "audit" && req.method === "GET") {
          json(res, 200, platformApplication.tenantAudit(credentials.legacy(s), tenantId));
          return;
        }
        throw new HttpError(
          404,
          "NOT_FOUND",
          "This tenant administration route was not found.",
        );
      }
      const workspaceRoute = path.match(
        /^\/api\/v1\/platform\/workspaces\/([^/]+)(?:\/(.*))?$/,
      );
      if (workspaceRoute) {
        const workspaceId = workspaceRoute[1]!,
          route = workspaceRoute[2] ?? "";
        const adminRoutes = ["grants", "invitations", "retention", "audit"];
        const administrative =
          adminRoutes.some(
            (prefix) => route === prefix || route.startsWith(prefix + "/"),
          ) || route.startsWith("connections") || route === "operations";
        const access = tenancy.access(
          workspaceId,
          s,
          administrative ? "admin" : "read",
        );
        if (route === "client-naming" || route.startsWith("client-naming/")) {
          const namingRoute = route.slice("client-naming".length).replace(/^\//, "");
          if (namingRoute === "" && req.method === "GET") { json(res, 200, clientNaming.registry(namingContext(s, workspaceId))); return; }
          if (namingRoute === "browser-reference" && req.method === "GET") {
            const reference = namingBrowserCookie(req, workspaceId);
            const view = clientNaming.browserReference(namingContext(s, workspaceId), reference, reference ? undefined : namingAssociationCookie(req, workspaceId));
            if (!reference) res.setHeader("Set-Cookie", `${namingBrowserCookieName(workspaceId)}=${view.browserReferenceId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${config.secureCookies || origin.startsWith("https:") ? "; Secure" : ""}`);
            json(res, 200, view); return;
          }
          if (namingRoute === "associations/forget" && req.method === "POST") {
            const input = await body(req); const live = auth(req), ctx = namingContext(live, workspaceId), reference = namingBrowserCookie(req, workspaceId);
            if (!reference) throw new HttpError(409, "NAMING_BROWSER_REFERENCE_REQUIRED", "Initialize this browser reference before forgetting an association.");
            const receipt = clientNaming.forget(ctx, input, reference);
            json(res, 201, receipt); return;
          }
          if (namingRoute === "positions" && req.method === "POST") {
            const input = await body(req); const live = auth(req);
            json(res, 201, clientNaming.createPosition(namingContext(live, workspaceId), input)); return;
          }
          if (namingRoute === "profiles" && req.method === "POST") { const input = await body(req); const live = auth(req); json(res, 201, clientNaming.createProfile(namingContext(live, workspaceId), input)); return; }
          if (namingRoute === "associations" && req.method === "POST") {
            const input = associationInputSchema.parse(await body(req)); const live = auth(req), ctx = namingContext(live, workspaceId);
            if (!ctx.access.canOperate) throw new HttpError(403, "NAMING_OPERATE_REQUIRED", "A current airport agent role is required for client setup.");
            const reference = namingBrowserCookie(req, workspaceId);
            if (!reference) throw new HttpError(409, "NAMING_BROWSER_REFERENCE_REQUIRED", "Initialize this browser reference before setup.");
            const receipt = clientNaming.associate(ctx, input, reference);
            json(res, 201, receipt); return;
          }
          const namingAction = namingRoute.match(/^(profiles|positions)\/([^/]+)\/(update|retire)$/);
          if (namingAction && req.method === "POST") {
            const input = await body(req); const live = auth(req), ctx = namingContext(live, workspaceId), id = decodeURIComponent(namingAction[2]!);
            const receipt = namingAction[1] === "positions" && namingAction[3] === "retire" ? clientNaming.retirePosition(ctx, id, input)
              : namingAction[1] === "profiles" && namingAction[3] === "retire" ? clientNaming.retireProfile(ctx, id, input)
              : namingAction[1] === "profiles" && namingAction[3] === "update" ? clientNaming.updateProfile(ctx, id, input) : undefined;
            if (!receipt) throw new HttpError(404, "NOT_FOUND", "This naming mutation was not found.");
            json(res, 201, receipt); return;
          }
          if (namingRoute.startsWith("associations/") && req.method === "GET") { json(res, 200, clientNaming.context(namingContext(s, workspaceId), decodeURIComponent(namingRoute.slice(13)))); return; }
          if (namingRoute.startsWith("operations/") && req.method === "GET") { json(res, 200, clientNaming.receipt(namingContext(s, workspaceId), decodeURIComponent(namingRoute.slice(11)))); return; }
          throw new HttpError(404, "NOT_FOUND", "This naming route was not found.");
        }
        if (route === "" && req.method === "GET") {
          json(res, 200, {
            ...access,
            sourceGeneration:
              access.mode === "demo"
                ? 0
                : integrations.getSourceContext(workspaceId).generation,
          });
          return;
        }
        if (route === "grants" && req.method === "POST") {
          const input = await body(req);
          auth(req);
          json(res, 201, platformApplication.setGrant(credentials.legacy(s), workspaceId, input));
          return;
        }
        if (route === "grants" && req.method === "GET") {
          json(res, 200, platformApplication.grants(credentials.legacy(s), workspaceId));
          return;
        }
        if (route.startsWith("grants/") && req.method === "DELETE") {
          json(res, 200, platformApplication.revokeGrant(credentials.legacy(s), workspaceId, route.split("/")[1]!));
          return;
        }
        if (route === "invitations" && req.method === "POST") {
          const input = await body(req);
          auth(req);
          json(res, 201, platformApplication.invite(credentials.legacy(s), workspaceId, input));
          return;
        }
        if ((route === "station-board" || route === "station-board/context" || route.startsWith("station-board/flights/")) && req.method === "GET") {
          const url = new URL(req.url!, "http://localhost"), ctx = integrationContext(s, workspaceId);
          const runId = url.searchParams.get("runId") ?? undefined;
          if (runId) {
            if (tenancy.runMovementAccess(runId, s).id !== workspaceId) throw new HttpError(403, "RUN_SCOPE_REQUIRED", "Use a run in this workspace.");
            membership(runId, s, true);
            if (authority.metadata(runId).status !== "active") throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Use the current run after reset.");
          }
          const run = runId ? authority.snapshot(runId) : undefined;
          const connected = run ? undefined : integrations.stationSource(ctx);
          const servicing = runId ? stationServicing(runId, credentials.legacy(s)) : { gate: false, lobby: false };
          const source = stationSource(ctx, run, connected, now(), servicing);
          json(res, 200, stationRead(route, ctx, source, url));
          return;
        }
        if (route.startsWith("customer-schema/")) {
          const schemaRoute = route.slice("customer-schema/".length);
          const ctx = schemaContext(s, workspaceId, new URL(req.url!, "http://localhost"));
          const readInput = () => {
            const params = new URL(req.url!, "http://localhost").searchParams;
            let reader: unknown;
            if (params.has("reader")) {
              const raw = params.get("reader")!;
              if (raw.length > 4096) throw new HttpError(400, "INVALID_REQUEST", "Reader declarations exceed the supported limit.");
              try { reader = JSON.parse(raw); } catch { throw new HttpError(400, "INVALID_REQUEST", "Supply a valid reader declaration."); }
            }
            return customerSnapshotRequestSchema.parse({ ...(params.has("fields") ? { fields: params.get("fields")!.split(",").filter(Boolean) } : {}), ...(params.has("cursor") ? { cursor: params.get("cursor")! } : {}), ...(reader !== undefined ? { reader } : {}) });
          };
          if (req.method !== "GET") auth(req);
          if (schemaRoute === "context" && req.method === "GET") {
            json(res, 200, schemaApplication.view(ctx));
            return;
          }
          if (schemaRoute === "registry" && req.method === "GET") { json(res, 200, customerSchemas.registry(ctx)); return; }
          if (schemaRoute === "field-catalog" && req.method === "GET") { json(res, 200, customerSchemas.fieldCatalog(ctx)); return; }
          if (schemaRoute === "registry" && req.method === "POST") { json(res, 201, customerSchemas.registerPermission(ctx, await body(req))); return; }
          if (schemaRoute === "grants" && req.method === "GET") { json(res, 200, customerSchemas.grants(ctx)); return; }
          if (schemaRoute === "grants" && req.method === "POST") { json(res, 201, customerSchemas.setGrant(ctx, await body(req))); return; }
          if (schemaRoute.startsWith("grants/") && req.method === "DELETE") { json(res, 200, customerSchemas.revokeGrant(ctx, decodeURIComponent(schemaRoute.slice(7)))); return; }
          if (schemaRoute === "staff-targets" && req.method === "GET") { json(res, 200, staffTargetListSchema.parse({ targets: approvedStaffTargets(ctx) })); return; }
          if (schemaRoute === "drafts" && req.method === "POST") { json(res, 201, customerSchemas.saveDraft(ctx, await body(req, CUSTOMER_SCHEMA_LIMITS.bundleBytes))); return; }
          if (schemaRoute === "preview" && req.method === "POST") { json(res, 200, customerSchemas.preview(ctx, await body(req, CUSTOMER_SCHEMA_LIMITS.bundleBytes))); return; }
          if (schemaRoute === "publish" && req.method === "POST") { json(res, 201, customerSchemas.publish(ctx, await body(req, CUSTOMER_SCHEMA_LIMITS.bundleBytes))); return; }
          if (schemaRoute === "snapshot" && req.method === "GET") {
            json(res, 200, customerSchemas.snapshot(ctx, readInput())); return;
          }
          if (schemaRoute === "query" && req.method === "POST") { json(res, 200, customerSchemas.query(ctx, await body(req))); return; }
          if (schemaRoute === "export" && req.method === "GET") { json(res, 200, customerSchemas.export(ctx, readInput())); return; }
          if (schemaRoute === "export" && req.method === "POST") { json(res, 200, customerSchemas.export(ctx, await body(req))); return; }
          if (schemaRoute === "tool" && req.method === "POST") { json(res, 200, customerSchemas.tool(ctx, await body(req))); return; }
          if (schemaRoute === "edits" && req.method === "POST") {
            const naming = namingInput(req, s, workspaceId), input = await body(req);
            json(res, 201, customerSchemas.edit(ctx, input, request => {
              const clientAttribution = naming();
              if (clientAttribution) operationalAttribution.save("customer-edit", ctx.readContext.tenantId, {
                contractVersion: 1, operationId: request.operationId, tenantId: ctx.readContext.tenantId,
                workspaceId, actorId: ctx.readContext.actorId, ...(request.scope.runId ? { runId: request.scope.runId } : {}), clientAttribution,
              });
            })); return;
          }
          const editAttribution = schemaRoute.match(/^receipts\/([^/]+)\/client-attribution$/);
          if (editAttribution && req.method === "GET") {
            const operationId = editAttribution[1]!, receipt = customerSchemas.receipt(ctx, operationId);
            json(res, 200, operationClientAttributionSchema.parse(operationalAttribution.read("customer-edit", ctx.readContext.tenantId, ctx.readContext.actorId, operationId) ?? {
              contractVersion: 1, operationId, tenantId: ctx.readContext.tenantId, workspaceId, actorId: ctx.readContext.actorId,
              ...(receipt.scope.runId ? { runId: receipt.scope.runId } : {}), clientAttribution: null,
            })); return;
          }
          if (schemaRoute.startsWith("receipts/") && req.method === "GET") { json(res, 200, customerSchemas.receipt(ctx, decodeURIComponent(schemaRoute.slice(9)))); return; }
          if (schemaRoute === "events" && req.method === "GET") { await customerSchemas.stream(req, res, ctx, readInput()); return; }
          throw new HttpError(404, "NOT_FOUND", "This customer schema route was not found.");
        }
        const connectedAttribution = route.match(/^(operations|party-operations)\/([^/]+)\/client-attribution$/);
        if (connectedAttribution && req.method === "GET" && access.mode === "connected") {
          const ctx = integrationContext(s, workspaceId), operationId = connectedAttribution[2]!;
          if (connectedAttribution[1] === "operations") await integrations.lookup(ctx, operationId);
          else await integrations.partyGet(ctx, operationId);
          const table = connectedAttribution[1] === "operations" ? "external_operations" : "party_operations";
          const original = store.get(`SELECT actor_id FROM ${table} WHERE tenant_id=? AND workspace_id=? AND operation_id=?`, ctx.tenantId, workspaceId, operationId)!;
          if (!ctx.authorize()) throw new HttpError(403, "FORBIDDEN", "Current workspace authorization is required.");
          json(res, 200, operationClientAttributionSchema.parse(operationalAttribution.read("connected", ctx.tenantId, original.actor_id, operationId) ?? {
            contractVersion: 1, operationId, tenantId: ctx.tenantId, workspaceId, actorId: original.actor_id, clientAttribution: null,
          }));
          return;
        }
        if (route === "party-operations" && req.method === "POST" && access.mode === "connected") {
          const input = await body(req); auth(req);
          json(res, 202, integrations.partySubmit(namedIntegrationContext(req, s, workspaceId), input)); return;
        }
        if (route === "party-operations" && req.method === "GET" && access.mode === "connected") {
          const url = new URL(req.url!, "http://localhost");
          json(res, 200, integrations.partyList(integrationContext(s, workspaceId), { after: url.searchParams.get("after") ?? undefined, limit: url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : undefined })); return;
        }
        const partyResume = route.match(/^party-operations\/([^/]+)\/resume$/);
        if (partyResume && req.method === "POST" && access.mode === "connected") {
          await body(req); auth(req);
          json(res, 202, await integrations.partyResume(integrationContext(s, workspaceId), decodeURIComponent(partyResume[1]!))); return;
        }
        if (route.startsWith("party-operations/") && req.method === "GET" && access.mode === "connected") {
          json(res, 200, await integrations.partyGet(integrationContext(s, workspaceId), decodeURIComponent(route.slice(17)))); return;
        }
        const approvalRoute = route.match(/^connections\/([^/]+)\/party-approval$/);
        if (approvalRoute && req.method === "POST" && access.mode === "connected") {
          const input = partyApprovalRequestSchema.parse(await body(req)); auth(req);
          const current = integrationContext(s, workspaceId, true);
          const installation = integrations.connectionInstallation(current, approvalRoute[1]!);
          const selected = new URL(req.url!, "http://localhost");
          selected.searchParams.set("namespace", installation.namespace);
          const schema = schemaContext(s, workspaceId, selected);
          if (schema.installation.environment !== installation.environment) throw new HttpError(409, "VIEW_SCOPE_CHANGED", "The source environment changed. Refresh before approval.");
          const permission = customerSchemas.permissionScope(schema, "source.actions.approve");
          const intersection = (left: string[], right: string[]) => left.includes("*") ? right : right.includes("*") ? left : left.filter((value) => right.includes(value));
          const scope = { airlines: intersection(current.airlines, permission.airlines), stations: intersection(current.stations, permission.stations) };
          const signature = canonical(permission);
          const ctx: IntegrationContext = { ...current, ...scope, capabilities: [...(current.capabilities ?? []), "source.actions.approve"], authorize: () => {
            current.authorize(); schema.authorize();
            if (canonical(customerSchemas.permissionScope(schema, "source.actions.approve")) !== signature) throw new HttpError(409, "VIEW_SCOPE_CHANGED", "Source approval authority changed. Refresh your scope.");
            return true;
          } };
          json(res, 201, partyApprovalSchema.parse(integrations.partyApprove(ctx, approvalRoute[1]!, input.action))); return;
        }
        if (access.mode !== "demo") {
          if (
            await integrations.handle(
              req,
              res,
              namedIntegrationContext(req, s, workspaceId, administrative),
              route,
              () => body(req),
            )
          )
            return;
        }
        throw new HttpError(
          404,
          "NOT_FOUND",
          "This workspace route was not found.",
        );
      }
      await operatingHttp(req,res,url,path,credentials.legacy(s));
      return;
    } catch (error) {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (error instanceof HttpError) {
        json(res, error.status, {
          ...(error instanceof RolledBackNamingError ? { namingRejection: error.namingRejection } : {}),
          error: {
            code: error.code,
            message: error.message,
            context: error.context,
          },
        });
        return;
      }
      if (error instanceof Error && error.name === "ZodError") {
        json(res, 400, {
          error: {
            code: "INVALID_REQUEST",
            message: "The request fields are invalid.",
          },
        });
        return;
      }
      if (config.runtimeTelemetry) config.runtimeTelemetry.emit("request-handler-failed", {});
      else console.error(error);
      json(res, 500, {
        error: {
          code: "INTERNAL_ERROR",
          message: "The service could not complete this request.",
        },
      });
    } finally { finishRequest?.(); }
  });
  config.runtimeTelemetry?.attach(server);
  scanner.attach(server, origin, async (req, realm) => realm === "product" ? credentials.product(req) : credentials.legacy(auth(req)), config.runtimeTelemetry);
  let cycleSequence = 0;
  const scheduledRuns = new Set<string>();
  const timer = setInterval(() => {
    if (closing) return;
    config.runtimeTelemetry?.progress(++cycleSequence, authority.queues.size);
    removeExpiredRuns(store, now(), authority);
    store.run("DELETE FROM sessions WHERE expires<=?", now());
    store.run("DELETE FROM previews WHERE run_id NOT IN (SELECT id FROM runs)");
    store.run("DELETE FROM admissions WHERE created<?", now() - 3600000);
    for (const r of store.all<RunMetadata>(
      "SELECT id FROM runs WHERE status=?",
      "active",
    )) {
      // Timer ticks carry no accepted original. Retain one exact-run admission
      // through waiting and execution; its callback samples the dispatch clock.
      if (scheduledRuns.has(r.id)) continue;
      scheduledRuns.add(r.id);
      const finishScheduler = config.runtimeTelemetry?.begin("pendingScheduler");
      void authority
        .queue(r.id, async () => {
          if (closing) return;
          const current = store.get<RunMetadata>(
            "SELECT id,status,kind,activity,created,retained_until FROM runs WHERE id=?",
            r.id,
          );
          if (!current || current.status !== "active") return;
          if(!authority.effectsAllowed(r.id))return;
          const wall = now();
          if (
            !syntheticEnvironments.persistentRun(r.id) && ((current.kind === "visitor" &&
              (wall - current.activity >= 3600000 ||
                wall - current.created >= 86400000)) ||
            (current.kind === "staff" && wall >= current.retained_until))
          ) {
            store.run("UPDATE runs SET status=? WHERE id=?", "expired", r.id);
            for (const c of streams.get(r.id) ?? []) c.res.end();
            return;
          }
          const clock = authority.clock(r.id);
          if (!syntheticEnvironments.persistentRun(r.id) && wall - current.activity >= 300000 && clock.state === "running") {
            // Settle each beat before advancing beyond its policy window, even
            // if a late timer wake crosses the inactivity threshold.
            const target = authority.currentTarget(r.id);
            await authority.settle(r.id, target);
            const current = authority.snapshot(r.id);
            authority.save(
              r.id,
              current.state,
              {
                ...current.clock,
                state: "paused",
                reason: "Paused for inactivity",
              },
              authority.pending(r.id),
              "clock.changed",
              randomUUID(),
              blankChanges(),
            );
            authority.onCommit(r.id);
          } else { await authority.pulse(r.id); if (!closing) syntheticEnvironments.replenish(r.id, authority); }
        })
        .then(() => { if (schedulerFailures.delete(r.id)) config.runtimeTelemetry?.emit("scheduler-failure-cleared", {runRef: config.runtimeTelemetry.reference(r.id)}); })
        .catch((error) => {
          schedulerFailures.add(r.id);
          if (config.runtimeTelemetry) config.runtimeTelemetry.emit("scheduler-cycle-failed", {runRef: config.runtimeTelemetry.reference(r.id)});
          else console.error("scheduler", error);
        }).finally(() => {
          scheduledRuns.delete(r.id);
          finishScheduler?.();
        });
    }
  }, config.schedulerIntervalMs ?? 250);
  timer.unref();
  let closePromise: Promise<void> | undefined;
  const shutdown = async () => {
    closing = true;
    authority.stopAutonomousPulses();
    for (const cleanup of agentStreams) cleanup();
    await agentApplication?.close();
    scanner.close();
    customerSchemas.close();
    await integrations.close();
    clearInterval(timer);
    for (const r of store.all<RunMetadata>(
      "SELECT id FROM runs WHERE status=?",
      "active",
    ))
      await authority.queue(r.id, async () => {
        if(!authority.effectsAllowed(r.id))return;
        for (const i of store.all("SELECT * FROM intents WHERE run_id=?", r.id))
          await authority.finishIntent(
            r.id,
            i.actor_id,
            JSON.parse(i.envelope),
            i.target,
          );
        if (authority.lifecycle?.autonomous(r.id))
          await authority.settleAcceptedDependencies(r.id);
        else
          await authority.settle(r.id, authority.currentTarget(r.id));
        const snap = authority.snapshot(r.id);
        authority.save(
          r.id,
          snap.state,
          { ...snap.clock, state: "paused", reason: "Paused for shutdown" },
          authority.pending(r.id),
          "clock.changed",
          randomUUID(),
          blankChanges(),
        );
      });
    for (const bucket of streams.values())
      for (const c of bucket) {
        clearInterval(c.timer);
        c.res.end();
      }
    if (server.listening)
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    await productPlatform?.close();
    store.close();
    releaseLease();
  };
  const close = () => (closePromise ??= shutdown());
  try {
    agentAuthorization.activateProfileRegistry();
  } catch (error) {
    try {
      await close();
    } finally {
      clearInterval(timer);
      if (store.db.isOpen) store.close();
      releaseLease();
    }
    throw error;
  }
  return {
    server,
    store,
    authority,
    productIdentity,
    agentAuthorization,
    agentApplication,
    close,
    backup: (path: string) => store.backup(path),
  };
}
