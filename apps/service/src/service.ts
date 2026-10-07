import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { randomUUID } from "node:crypto";
import { serveUi } from "./static-ui.js";
import { resolve } from "node:path";
import {
  parseCommand,
  presetSchema,
  type CommandEnvelope,
  type OperationalState,
  type Receipt,
  type Role,
  associationInputSchema,
} from "@airline/contracts";
import { createFlightPreview, commitFlightPreview } from "@airline/domain";
import { Authority, type RunRecord, type RunMetadata } from "./authority.js";
import { acquireWriterLease } from "./writer-lease.js";
import { Store } from "./store.js";
import { ProductIdentity, productIdentityConfiguration, type ProductIdentityConfig } from "./product-identity.js";
import { ProductPlatform, type ProductPlatformConfig } from "./product-platform.js";
import { CredentialAuthorities } from "./credential-authority.js";
import { DeploymentOperators } from "./deployment-operators.js";
import { PlatformApplication } from "./platform-application.js";
import { Tenancy, DEMO_WORKSPACE } from "./tenancy.js";
import { ClientNamingRuntime, namingBrowserCookieName, namingBrowserCookie, namingAssociationCookie, type NamingContext } from "./client-naming.ts";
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
} from "./integrations/runtime.js";
import { operationalHistory } from "./history.js";
import { OperationalAttribution } from "./operational-attribution.js";
import { operationClientAttributionSchema, type ClientAttribution } from "../../../packages/contracts/src/operational-attribution.js";
import { CustomerSchemaRuntime, type SchemaContext, type ProviderAttribute } from "./customer-schema.js";
import { StationBoardReader, stationFlightDetail, stationReadContext, type StationReadSource } from "./station-board.js";
import { stationSource } from "./station-source.js";
import { StationRuns } from "./station-runs.js";
import { workspaceReadContext } from "./workspace-read-context.js";
import { syntheticSource } from "./synthetic-source.js";
import { ScannerRuntime } from "./scanner.js";
import { scannerPhaseBarrier } from "./scanner-phase.js";
import { scannerFixtureSetup } from "./scanner-fixtures.js";
import { fieldMappingSchema, customerInstallationSchema, customerSchemaContextSchema, staffTargetListSchema, customerSnapshotRequestSchema, partyApprovalRequestSchema, partyApprovalSchema, CUSTOMER_SCHEMA_LIMITS, type FieldDefinition, type FieldMapping, type CanonicalRecord, type FieldValue } from "../../../packages/contracts/src/customer-schema.js";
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
  integrationProfiles?: IntegrationProfile[];
  deployment?: DeploymentConfig;
  /** RNG boundary for controlled service tests. Never configured by an HTTP request. */
  clientCodeCandidate?: () => string;
  productIdentity?: ProductIdentityConfig;
  productPlatform?: ProductPlatformConfig;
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
  let productIdentity: ProductIdentity | undefined;
  let productPlatform: ProductPlatform | undefined;
  let deploymentOperators: DeploymentOperators;
  const syntheticReads = new WeakMap<IntegrationContext, string>();
  const scannerFixture = scannerFixtureSetup();
  const authority = new Authority(store, now, config.log);
  const operationalAttribution = new OperationalAttribution(store);
  try {
    const identityConfig = config.productIdentity ?? productIdentityConfiguration();
    productIdentity = identityConfig ? await ProductIdentity.create(store, identityConfig, origin, now, !!config.secureCookies) : undefined;
    tenancy = new Tenancy(store, now, config.deployment, actorId => productIdentity?.actorExists(actorId) ?? false);
    deploymentOperators = new DeploymentOperators(store, now, actorId => productIdentity?.actorExists(actorId) ?? false);
    productPlatform = productIdentity ? await ProductPlatform.create(productIdentity, tenancy, config.productPlatform ?? { configurationPath: process.env.OPS_PRODUCT_PLATFORM_CONFIG_PATH }, actorId => deploymentOperators.has(actorId)) : undefined;
    clientNaming = new ClientNamingRuntime(store, config.clientCodeCandidate);
    authority.backfillFixtureSeeds();
    await authority.recover();
    integrations = new IntegrationRuntime(store, {
      profiles: config.integrationProfiles,
      now,
    });
    stationBoards = new StationBoardReader(store, now);
    stationRuns = new StationRuns(store, tenancy, now);
    customerSchemas = new CustomerSchemaRuntime(store, {
      now,
      sourceProjection: (ctx) => {
        const runId = syntheticReads.get(ctx);
        return runId ? syntheticSource(authority.snapshot(runId), ctx) : integrations.snapshot(ctx);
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
  const credentials = new CredentialAuthorities(store, productIdentity, origin, now);
  const platformApplication = new PlatformApplication(tenancy, deploymentOperators, workspaceId => integrations.getSourceContext(workspaceId).generation);
  const schedulerFailures = new Set<string>();
  const streams = new Map<
    string,
    Set<{
      res: ServerResponse;
      actorId: string;
      sessionHash: string;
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
    const r = authority.metadata(runId);
    if (
      r.status === "active" &&
      ((r.kind === "visitor" &&
        (now() - r.activity >= 3600000 || now() - r.created >= 86400000)) ||
        (r.kind === "staff" && r.retained_until <= now()))
    ) {
      store.run("UPDATE runs SET status=? WHERE id=?", "expired", runId);
      r.status = "expired";
    }
    if (r.status === "expired" || r.retained_until <= now())
      throw new HttpError(403, "RUN_EXPIRED", "This run has expired.");
    const m = store.get(
      "SELECT role FROM memberships WHERE run_id=? AND actor_id=? AND revoked=0",
      runId,
      s.actor_id,
    );
    if (!m)
      throw new HttpError(
        403,
        "RUN_SCOPE_REQUIRED",
        "Join this run before opening it.",
      );
    const workspace = movementsOnly ? tenancy.runMovementAccess(runId, s) : tenancy.runAccess(runId, s);
    if (workspace.id !== DEMO_WORKSPACE) {
      if (workspace.role === "observer" || workspace.role === "administrator")
        return "observer";
      if (workspace.role === "airport-agent" && m.role === "facilitator")
        return "airport-agent";
    }
    return m.role as Role;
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
  function namingContext(s: Session, workspaceId: string): NamingContext {
    const current = () => {
      const live = store.get<Session>("SELECT * FROM sessions WHERE token_hash=?", s.token_hash);
      if (!live || live.expires <= now()) throw new HttpError(401, "SESSION_REQUIRED", "Sign in before using client naming.");
      const tenantId = tenancy.workspace(workspaceId).tenant_id;
      const canNamingAdmin = tenancy.tenantAdmin(tenantId, live.actor_id);
      return { ...tenancy.access(workspaceId, live, "read"), canNamingAdmin,
        ...(canNamingAdmin ? { administrationStations: tenancy.access(workspaceId, live, "admin").stations } : {}) };
    };
    return { access: current(), authorize: current, browserBootstrapKey: digest(`${s.token_hash}:${workspaceId}`) };
  }
  function integrationContext(
    s: Session,
    workspaceId: string,
    administrative = false,
  ): IntegrationContext {
    const action = administrative ? "admin" : "read";
    const access = tenancy.access(workspaceId, s, action);
    return workspaceReadContext(access, () => {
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
    });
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
    const access = tenancy.access(workspaceId, s, "read");
    const readContext = integrationContext(s, workspaceId);
    const runId = url?.searchParams.get("runId") ?? undefined;
    let runRole: Role | undefined;
    if (runId) {
      if (tenancy.runAccess(runId, s).id !== workspaceId) throw new HttpError(403, "RUN_SCOPE_REQUIRED", "Use a run in this workspace.");
      runRole = membership(runId, s);
      if (authority.metadata(runId).status !== "active") throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Use the current run after reset.");
      syntheticReads.set(readContext, runId);
    }
    const connectedView = access.mode === "demo" || runId ? undefined : integrations.snapshot(readContext);
    const namespaces = connectedView ? [...new Set([...connectedView.records.map((record) => record.provenance.namespace), ...connectedView.bindings.filter((binding) => binding.capability.endsWith(".read")).map((binding) => binding.namespace)])] : [`synthetic:${runId ?? "catalog"}`];
    const requested = url?.searchParams.get("namespace");
    if (requested && !namespaces.includes(requested)) throw new HttpError(403, "INSTALLATION_SCOPE_REQUIRED", "Select a currently authorized source installation.");
    const namespace = requested ?? namespaces[0] ?? `workspace:${workspaceId}`;
    const environment = access.mode === "demo" || runId ? "synthetic" : integrations.installation(readContext, namespace)?.environment ?? "controlled";
    const installation = customerInstallationSchema.parse({ id: `${access.tenantId}:${environment}:${environment === "synthetic" ? "simulator" : namespace}`, environment, namespace });
    return {
      readContext, installation, ...(runId ? { synthetic: { runId, resetGeneration: 0 } } : {}), canAdmin: access.canAdmin,
      authorize: () => {
        readContext.authorize();
        if (runId) {
          const live = store.get<Session>("SELECT * FROM sessions WHERE token_hash=?", s.token_hash);
          if (!live) throw new HttpError(401, "SESSION_REQUIRED", "Your session expired.");
          if (tenancy.runAccess(runId, live).id !== workspaceId || membership(runId, live) !== runRole || authority.metadata(runId).status !== "active") throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "The run or its access changed. Refresh the current view.");
        }
        return true;
      },
    };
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
    preset: Parameters<Authority["create"]>[0],
    kind: "visitor" | "staff",
    s: Session,
    workspaceId: string,
    imported?: Omit<TrainingImport, "syntheticFlightId">,
  ) {
    const snap = authority.create(
      preset,
      kind,
      s.actor_id,
      imported
        ? (state) => seedTraining(state, imported.importedFlight)
        : scannerFixture.enabled && preset === "normal" && workspaceId === DEMO_WORKSPACE
          ? (state) => ({ state: scannerFixture.prepare(state) })
          : undefined,
    );
    tenancy.attachRun(snap.runId, workspaceId);
    if (imported)
      store.run(
        "INSERT INTO training_imports VALUES(?,?)",
        snap.runId,
        JSON.stringify({
          ...imported,
          syntheticFlightId: snap.state.flights[0]!.id,
        }),
      );
    tenancy.runAccess(snap.runId, s, true);
    return snap;
  }
  function runContext(runId: string, s: Session) {
    const access = tenancy.runAccess(runId, s),
      row = store.get(
        "SELECT value FROM training_imports WHERE run_id=?",
        runId,
      );
    let training;
    if (row) {
      const imported = JSON.parse(row.value) as TrainingImport;
      const overlay = integrations.snapshot(integrationContext(s, access.id));
      const currentExternalFlight = overlay.records.find((r) => r.id === imported.importedFlight.id) ?? null;
      training = {
        ...imported,
        currentExternalFlight,
        overlayReady: overlay.ready,
        comparison: trainingComparison(imported, currentExternalFlight, authority.snapshot(runId).state),
      };
    }
    return {
      ...access,
      workspaceId: access.id,
      sourceGeneration:
        access.mode === "demo"
          ? 0
          : integrations.getSourceContext(access.id).generation,
      ...(training ? { training } : {}),
    };
  }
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
  function currentAccess(s: Session, runId: string, active = false): Role {
    const live = store.get<Session>(
      "SELECT * FROM sessions WHERE token_hash=?",
      s.token_hash,
    );
    if (!live || live.expires <= now())
      throw new HttpError(
        401,
        "SESSION_REQUIRED",
        "Your session expired. Sign in again before continuing.",
      );
    const role = membership(runId, live);
    if (active && authority.metadata(runId).status !== "active")
      throw new HttpError(
        409,
        "RUN_REPLACED",
        "This run was reset. Join its replacement before making changes.",
      );
    return role;
  }
  function activity(id: string) {
    store.run(
      "UPDATE runs SET activity=? WHERE id=? AND status=?",
      now(),
      id,
      "active",
    );
  }
  function drain(
    runId: string,
    client: {
      res: ServerResponse;
      actorId: string;
      sessionHash: string;
      workstationId?: string;
      workspaceVersion?: number;
      cursor: number;
      noticeHead?: number;
      noticeDelay?: number;
    },
  ) {
    const m = store.get(
      "SELECT role FROM memberships WHERE run_id=? AND actor_id=? AND revoked=0",
      runId,
      client.actorId,
    );
    const run = store.get<RunMetadata>(
      "SELECT id,status,retained_until,sequence FROM runs WHERE id=?",
      runId,
    );
    const activeSession = store.get(
      "SELECT expires FROM sessions WHERE token_hash=? AND actor_id=?",
      client.sessionHash,
      client.actorId,
    );
    if (client.res.destroyed || client.res.writableEnded) return;
    try {
      const access = tenancy.runAccess(runId, {
        actor_id: client.actorId,
        staff: 0,
      });
      if (
        client.workspaceVersion !== undefined &&
        access.visibilityVersion !== client.workspaceVersion
      ) {
        client.res.end();
        return;
      }
    } catch {
      client.res.end();
      return;
    }
    if (
      !run ||
      !activeSession ||
      activeSession.expires <= now() ||
      !m ||
      run.status === "expired" ||
      run.retained_until <= now()
    ) {
      client.res.end();
      return;
    }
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
    for (const row of store.all(
      "SELECT * FROM journal WHERE run_id=? AND sequence>? AND created<=? ORDER BY sequence",
      runId,
      client.cursor,
      now() - delay,
    )) {
      client.res.write(
        `id: ${runId}:${row.sequence}\nevent: transaction\ndata: ${row.event}\n\n`,
      );
      client.cursor = row.sequence;
      if (JSON.parse(row.event).type === "run.replaced") {
        client.res.end();
        break;
      }
    }
  }
  authority.onCommit = (runId) => {
    store.afterCommit(() => {
      scanner.onRunCommit(runId);
      queueMicrotask(() => {
        for (const c of streams.get(runId) ?? []) drain(runId, c);
      });
    });
  };
  interface CapturedNamingContext { associationId?: string; captureReference?: string; browserReferenceId?: string; requiredAssociationId?: string }
  function captureNaming(req: IncomingMessage, workspaceId: string): CapturedNamingContext {
    return { associationId: req.headers["x-client-association"]?.toString(),
      captureReference: req.headers["x-client-context"]?.toString(), browserReferenceId: namingBrowserCookie(req, workspaceId), requiredAssociationId: namingAssociationCookie(req, workspaceId) };
  }
  function admitNaming(s: Session, workspaceId: string, captured: CapturedNamingContext): ClientAttribution | null {
    const { associationId, captureReference, browserReferenceId } = captured;
    const requiredAssociationId = browserReferenceId
      ? clientNaming.browserAssociation(namingContext(s, workspaceId), browserReferenceId)
      : clientNaming.browserAssociation(namingContext(s, workspaceId)) ?? captured.requiredAssociationId;
    if (!associationId && !captureReference && !requiredAssociationId) return null;
    if (!associationId || !captureReference)
      throw new HttpError(409, "CLIENT_CONTEXT_REQUIRED", "Refresh and submit this named client's captured context.");
    if (requiredAssociationId !== associationId)
      throw new HttpError(409, "NAMING_ASSOCIATION_CHANGED", "Submit the association explicitly attached to this browser.");
    return clientNaming.admit(namingContext(s, workspaceId), associationId, captureReference);
  }
  function namingInput(req: IncomingMessage, s: Session, workspaceId: string) {
    const captured = captureNaming(req, workspaceId);
    return () => admitNaming(s, workspaceId, captured);
  }
  function namedIntegrationContext(req: IncomingMessage, s: Session, workspaceId: string, administrative = false): IntegrationContext {
    const ctx = integrationContext(s, workspaceId, administrative), naming = namingInput(req, s, workspaceId);
    return { ...ctx, admitClient: (operationId, destinations) => {
      const clientAttribution = naming();
      if (clientAttribution) operationalAttribution.save("connected", ctx.tenantId, { contractVersion: 1, operationId,
        tenantId: ctx.tenantId, workspaceId: ctx.workspaceId, actorId: ctx.actorId, clientAttribution, destinations });
    } };
  }
  function saveSimulatorNaming(runId: string, s: Session, envelope: CommandEnvelope, clientAttribution: ClientAttribution | null) {
    if (!clientAttribution) return;
    const access = tenancy.runAccess(runId, s, true);
    if (clientAttribution.tenantId !== access.tenantId)
      throw new HttpError(403, "TENANT_SCOPE_REQUIRED", "The original client naming belongs to another tenant.");
    if (!store.get("SELECT id FROM workstations WHERE id=? AND run_id=? AND actor_id=?", envelope.workstationId, runId, s.actor_id))
      throw new HttpError(403, "WORKSTATION_REQUIRED", "Register this workstation before acting.");
    if (clientAttribution.station !== authority.snapshot(runId).state.workstations.find(item => item.id === envelope.workstationId)?.station)
      throw new HttpError(409, "CLIENT_STATION_CHANGED", "Register an operating context at this client's current station.");
    operationalAttribution.save("simulator", runId, { contractVersion: 1, operationId: envelope.operationId,
      tenantId: access.tenantId, workspaceId: access.id, runId, actorId: s.actor_id, workstationId: envelope.workstationId, clientAttribution });
  }
  async function command(
    runId: string,
    s: Session,
    role: Role,
    e: CommandEnvelope,
    naming: () => ClientAttribution | null = () => null,
  ): Promise<any> {
    return authority.queue(runId, async () => {
      role = currentAccess(s, runId);
      const old = authority.existing(runId, s.actor_id, e);
      if (old) return old;
      const r = authority.metadata(runId);
      if (r.status === "replaced")
        throw new HttpError(
          409,
          "RUN_REPLACED",
          "This run was reset. Explicitly join its replacement.",
          { replacementRunId: r.replacement },
        );
      const ws = store.get(
        "SELECT * FROM workstations WHERE id=? AND run_id=? AND actor_id=?",
        e.workstationId,
        runId,
        s.actor_id,
      );
      if (!ws)
        throw new HttpError(
          403,
          "WORKSTATION_REQUIRED",
          "Register this workstation before acting.",
        );
      const controls = [
        "pause",
        "resume",
        "setSpeed",
        "step",
        "advance",
        "reset",
      ];
      const staff = [
        "addFlight",
        "changeGate",
        "delayFlight",
        "changeGateAndDelay",
        "observeFlightMovement",
        "failNextOutput",
        "delayLiveDelivery",
        "loseNextReply",
        "expireHistory",
      ];
      const authorize = (effectiveRole: Role) => {
        tenancy.runAccess(runId, s, true);
        if (effectiveRole === "observer")
          throw new HttpError(403, "FORBIDDEN", "Observers can read this run.");
        if (
          (controls.includes(e.command) &&
            !["facilitator", "visitor-agent"].includes(effectiveRole)) ||
          (staff.includes(e.command) && effectiveRole !== "facilitator")
        )
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Your run role does not allow this action.",
          );
        if (["completePrintJob", "observeBagLoaded"].includes(e.command))
          throw new HttpError(
            403,
            "FORBIDDEN",
            "This observation belongs to a virtual device.",
          );
      };
      authorize(role);
      await authority.settle(runId, authority.currentTarget(runId));
      // Settlement yields to IO. A still-valid session may now hold a weaker grant.
      role = currentAccess(s, runId, true);
      authorize(role);
      const admit = () => saveSimulatorNaming(runId, s, e, naming());
      if (controls.includes(e.command) && e.command !== "reset")
        return authority.clockControl(runId, s.actor_id, role, e, admit);
      if (e.command === "reset") {
        const preset = (e.payload as any).preset ?? r.preset;
        if (preset === "empty-lab" && role !== "facilitator")
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Empty lab is available to staff.",
          );
        const receipt = store.transaction(() => {
          if (r.kind === "visitor") {
            const admission = digest(s.actor_id);
            const hourly = store.get(
              "SELECT COUNT(*) AS n FROM admissions WHERE admission_key=? AND created>?",
              admission,
              now() - 3600000,
            )!.n;
            if (hourly >= 5)
              throw new HttpError(
                429,
                "RUN_LIMIT_REACHED",
                "The visitor creation limit has been reached.",
                { retryAfterSeconds: 3600 },
              );
            store.run("INSERT INTO admissions VALUES(?,?)", admission, now());
          }
          const scope = tenancy.runAccess(runId, s, true);
          const importedRow = store.get(
            "SELECT value FROM training_imports WHERE run_id=?",
            runId,
          );
          const next = createScopedRun(
            preset,
            r.kind,
            s,
            scope.id,
            importedRow ? JSON.parse(importedRow.value) : undefined,
          );
          store.run(
            "UPDATE runs SET status=?,replacement=?,retained_until=? WHERE id=?",
            "replaced",
            next.runId,
            r.kind === "staff" ? r.retained_until : now() + 3600000,
            runId,
          );
          const snap = authority.snapshot(runId);
          const value: Receipt = {
            schemaVersion: 1,
            runId,
            operationId: e.operationId,
            command: e.command,
            outcome: {
              status: "committed",
              code: "RUN_REPLACED",
              message: "A fresh run is ready. Join it explicitly.",
              details: { replacementRunId: next.runId, snapshot: next },
            },
            changes: blankChanges(),
            committedCursor: snap.cursor,
            simulationTime: snap.clock.simulationTime,
            wallTime: new Date(now()).toISOString(),
          };
          authority.save(
            runId,
            snap.state,
            { ...snap.clock, state: "paused" },
            authority.pending(runId),
            "run.replaced",
            e.operationId,
            blankChanges(),
            // The owner receipt may include its new snapshot. Old subscribers
            // receive only the fencing fact until they explicitly rejoin.
            {
              ...value.outcome,
              details: { replacementRunId: next.runId },
            },
            { actorId: s.actor_id, envelope: e, value, admit },
          );
          return value;
        });
        authority.onCommit(runId);
        return receipt;
      }
      if (
        ["delayLiveDelivery", "loseNextReply", "expireHistory"].includes(
          e.command,
        )
      ) {
        const receipt = store.transaction(() => {
          const target = (e.payload as any).workstationId;
          if (
            target &&
            !store.get(
              "SELECT id FROM workstations WHERE id=? AND run_id=?",
              target,
              runId,
            )
          )
            throw new HttpError(
              422,
              "WORKSTATION_NOT_FOUND",
              "Choose a workstation in this run.",
            );
          if (e.command === "delayLiveDelivery")
            store.run(
              "UPDATE workstations SET fault_delay=? WHERE id=?",
              (e.payload as any).delayMs,
              target,
            );
          if (e.command === "loseNextReply")
            store.run(
              "UPDATE workstations SET lose_reply=1 WHERE id=?",
              target,
            );
          if (e.command === "expireHistory")
            store.run("DELETE FROM journal WHERE run_id=?", runId);
          const snap = authority.snapshot(runId);
          const receipt: Receipt = {
            schemaVersion: 1,
            runId,
            operationId: e.operationId,
            command: e.command,
            outcome: {
              status: "committed",
              code: "COMPLETED",
              message: "The bounded transport exercise is armed.",
            },
            changes: blankChanges(),
            committedCursor: snap.cursor,
            simulationTime: snap.clock.simulationTime,
            wallTime: new Date(now()).toISOString(),
          };
          authority.save(
            runId,
            snap.state,
            snap.clock,
            authority.pending(runId),
            "operation.committed",
            e.operationId,
            blankChanges(),
            receipt.outcome,
            { actorId: s.actor_id, envelope: e, value: receipt, admit },
          );
          return receipt;
        });
        authority.onCommit(runId);
        return receipt;
      }
      if (e.command === "addFlight") {
        const row = store.get(
          "SELECT * FROM previews WHERE id=? AND run_id=? AND actor_id=?",
          (e.payload as any).previewId,
          runId,
          s.actor_id,
        );
        const snap = authority.snapshot(runId);
        let result;
        try {
          if (!row) throw new Error("PREVIEW_NOT_FOUND");
          result = commitFlightPreview(
            snap.state,
            JSON.parse(row.preview),
            snap.clock.simulationTime,
            new Date(now()).toISOString(),
          );
        } catch (error) {
          result = {
            state: snap.state,
            changes: blankChanges(),
            workIntents: [],
            outcome: {
              status: "rejected" as const,
              code: error instanceof Error ? error.message : "PREVIEW_INVALID",
              message:
                "The preview cannot be committed. Create a fresh preview.",
            },
          };
        }
        const pending = authority.pending(runId);
        if (result.outcome.status === "committed") {
          const added = JSON.parse(row!.preview);
          result.outcome.details = {
            ...(result.outcome.details ?? {}),
            preview: {
              id: added.id,
              input: added.input,
              seed: added.seed,
              versions: added.versions,
              counts: added.counts,
              schedule: added.schedule,
              departureUtc: added.departureUtc,
              arrivalUtc: added.arrivalUtc,
              expiresAt: added.expiresAt,
            },
          };
          for (const w of added.schedule)
            pending.push({
              id: w.workId,
              kind: "check-in",
              dueTime: w.dueTime,
              timeBasis: "simulation",
              order: pending.length,
              status: "pending",
              attempt: 0,
              operationId: randomUUID(),
              payload: { passengerLegId: w.passengerLegId },
              workstationId: "simulator",
            });
          const flight = added.records.flights[0];
          pending.push({
            id: `${added.id}-boarding`,
            kind: "boarding",
            dueTime: new Date(
              Date.parse(flight.estimatedDeparture) - 30 * 60000,
            ).toISOString(),
            timeBasis: "simulation",
            order: pending.length,
            status: "pending",
            attempt: 0,
            operationId: randomUUID(),
            payload: { flightLegId: flight.id },
            workstationId: "simulator",
          });
        }
        const receipt: Receipt = {
          schemaVersion: 1,
          runId,
          operationId: e.operationId,
          command: e.command,
          outcome: result.outcome,
          changes: result.changes,
          committedCursor: snap.cursor,
          simulationTime: snap.clock.simulationTime,
          wallTime: new Date(now()).toISOString(),
        };
        authority.save(
          runId,
          result.state,
          snap.clock,
          pending,
          result.outcome.status === "committed"
            ? "operation.committed"
            : "operation.rejected",
          e.operationId,
          result.changes,
          result.outcome,
          { actorId: s.actor_id, envelope: e, value: receipt, admit },
        );
        authority.onCommit(runId);
        return receipt;
      }
      const result = authority.operational(runId, s.actor_id, role, e, "employee", undefined, admit);
      await authority.settle(
        runId,
        Date.parse(authority.clock(runId).simulationTime),
        true,
      );
      return result;
    });
  }
  const scanner = new ScannerRuntime(store, {
    now,
    snapshot: (runId) => authority.snapshot(runId),
    execute: (runId, s, envelope, clientAttribution) => command(runId, s, currentAccess(s, runId), envelope, () => clientAttribution),
    admitClient: (runId, s, captured) => admitNaming(s, tenancy.runAccess(runId, s, true).id, captured),
    lookup: (runId, actorId, operationId) => authority.lookup(runId, actorId, operationId),
    phase: scannerPhaseBarrier(),
    authorize: (runId, s, operate) => {
      const role = currentAccess(s, runId, operate);
      const access = tenancy.runAccess(runId, s, operate);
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
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", origin),
        path = url.pathname;
      res.setHeader("X-Content-Type-Options", "nosniff");
      if (req.headers.origin === origin) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Access-Control-Allow-Credentials", "true");
        res.setHeader("Vary", "Origin");
      }
      if (req.method === "OPTIONS") {
        res.writeHead(204, {
          "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type,X-CSRF-Token",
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
      if (path.startsWith("/api/v1/app/operations/")) {
        if (closing) throw new HttpError(503, "SERVICE_STOPPING", "The service is stopping.");
        const credential = await credentials.product(req);
        if (req.method !== "GET") credential.assertMutation(req);
        if (path === "/api/v1/app/operations/platform/context" && req.method === "GET") {
          json(res, 200, platformApplication.context(credential)); return;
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
        if (path === "/api/v1/app/operations/platform/admission" && req.method === "GET") {
          json(res, 200, admission.view); return;
        }
        if (path === "/api/v1/app/operations/platform/view" && req.method === "GET") {
          json(res, 200, platformApplication.context(credential)); return;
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
      const productStation = path.match(/^\/api\/v1\/app\/workspaces\/([^/]+)\/(station-board(?:\/context|\/runs|\/flights\/[^/]+)?)$/);
      if (productStation && req.method === "GET") {
        if (!productIdentity || !productPlatform) throw new HttpError(503, "PRODUCT_IDENTITY_DISABLED", "Application sign-in is not configured.");
        const principal = await productIdentity.admit(req);
        const admission = await productPlatform.admit(principal, productStation[1]!);
        // Finish all awaited policy work before capturing current source/run facts.
        // Station projection is synchronous; no stale capture crosses a flag await.
        const current = () => tenancy.access(admission.access.id, productIdentity!.assertCurrent(principal), "read");
        const ctx = workspaceReadContext(admission.access, current), route = productStation[2]!, url = new URL(req.url!, "http://localhost");
        if (route === "station-board/runs") {
          const result = stationRuns.list(productIdentity.assertCurrent(principal), admission.access.id);
          ctx.authorize(); json(res, 200, result); return;
        }
        const runId = url.searchParams.get("runId") ?? undefined;
        if (admission.access.mode !== "connected" && !runId) throw new HttpError(422, "RUN_SELECTION_REQUIRED", "Choose an explicitly assigned emulator run.");
        if (runId) stationRuns.authorize(runId, productIdentity.assertCurrent(principal), admission.access.id);
        const run = runId ? authority.snapshot(runId) : undefined;
        const source = stationSource(ctx, run, run ? undefined : integrations.stationSource(ctx), now());
        const result = stationRead(route, ctx, source, url);
        ctx.authorize();
        if (runId) stationRuns.authorize(runId, productIdentity.assertCurrent(principal), admission.access.id);
        json(res, 200, result); return;
      }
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
      if (path === "/api/v1/session/signout" && req.method === "POST") {
        store.transaction(() => {
          scanner.revokeSession(s.token_hash);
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
          let servicing = { gate: false, lobby: false };
          if (runId) {
            try {
              const role = membership(runId, s), access = tenancy.runAccess(runId, s, true);
              const permits = (capability: string) => !access.capabilities || access.capabilities.includes("*") || access.capabilities.includes(capability);
              const canService = role !== "observer" && access.canOperate && permits("passenger.read") && permits("reservation.read") && permits("flight.read");
              servicing = { gate: canService && permits("boarding.read") && permits("boarding.board"), lobby: canService && permits("acceptance.read") && permits("acceptance.checkIn") };
            } catch (error) { if (!(error instanceof HttpError) || error.status !== 403) throw error; }
          }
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
            const namespaces = ctx.installation.environment === "synthetic" ? [ctx.installation.namespace] : [...new Set(integrations.snapshot(ctx.readContext).bindings.filter((binding) => binding.capability.endsWith(".read")).map((binding) => binding.namespace))];
            const installations = namespaces.map((namespace) => { const environment = ctx.installation.environment === "synthetic" ? "synthetic" : integrations.installation(ctx.readContext, namespace)?.environment ?? "controlled"; return { id: `${ctx.readContext.tenantId}:${environment}:${environment === "synthetic" ? "simulator" : namespace}`, environment, namespace }; });
            json(res, 200, customerSchemaContextSchema.parse({ contractVersion: 1, installation: ctx.installation, installations, synthetic: ctx.synthetic, canAdmin: ctx.canAdmin, canOperate: ctx.readContext.canOperate, permissions: customerSchemas.permissions(ctx), activeRevision: customerSchemas.activeRevision(ctx) }));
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
          if (schemaRoute === "events" && req.method === "GET") { customerSchemas.stream(req, res, ctx, readInput()); return; }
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
      if (path === "/api/v1/runs" && req.method === "POST") {
        const b = await body(req);
        auth(req);
        const preset = presetSchema.parse(b.preset ?? "normal");
        if (b.kind !== undefined && !["visitor", "staff"].includes(b.kind))
          throw new HttpError(
            400,
            "INVALID_RUN_KIND",
            "Choose a visitor or staff run.",
          );
        const kind = b.kind === "staff" ? "staff" : "visitor";
        if (preset === "empty-lab" && kind !== "staff")
          throw new HttpError(
            403,
            "FORBIDDEN",
            "Empty lab requires a staff run.",
          );
        const workspace = tenancy.access(
          String(b.workspaceId ?? DEMO_WORKSPACE),
          s,
          "operate",
        );
        if (
          (kind === "staff" || preset === "empty-lab") &&
          !s.staff &&
          workspace.id === DEMO_WORKSPACE
        )
          throw new HttpError(403, "FORBIDDEN", "Staff sign-in is required.");
        if (workspace.mode === "connected")
          throw new HttpError(
            422,
            "CONNECTED_RUN_UNAVAILABLE",
            "Connected workspaces use their configured source instead of a synthetic run.",
          );
        let imported: Omit<TrainingImport, "syntheticFlightId"> | undefined;
        if (workspace.mode === "training") {
          if (typeof b.importRecordId !== "string")
            throw new HttpError(
              422,
              "TRAINING_IMPORT_REQUIRED",
              "Select an authorized source flight snapshot for training.",
            );
          const capture = integrations.captureTrainingFlight(
            integrationContext(s, workspace.id),
            b.importRecordId,
          );
          imported = {
            importedFlight: capture.record,
            sourceGeneration: capture.generation,
          };
        } else if (b.importRecordId !== undefined)
          throw new HttpError(
            422,
            "TRAINING_MODE_REQUIRED",
            "Flight imports belong to training workspaces.",
          );
        const admission = digest(s.actor_id);
        let snap;
        store.transaction(() => {
          if (kind === "visitor") {
            store.run(
              "UPDATE runs SET status=? WHERE kind=? AND status=? AND (activity<=? OR created<=?)",
              "expired",
              "visitor",
              "active",
              now() - 3600000,
              now() - 86400000,
            );
            const active = store.get(
              "SELECT COUNT(*) AS n FROM memberships m JOIN runs r ON r.id=m.run_id WHERE m.actor_id=? AND r.kind=? AND r.status=?",
              s.actor_id,
              "visitor",
              "active",
            )!.n;
            const global = store.get(
              "SELECT COUNT(*) AS n FROM runs WHERE kind=? AND status=?",
              "visitor",
              "active",
            )!.n;
            const hourly = store.get(
              "SELECT COUNT(*) AS n FROM admissions WHERE admission_key=? AND created>?",
              admission,
              now() - 3600000,
            )!.n;
            if (active >= 1 || global >= 20 || hourly >= 5)
              throw new HttpError(
                429,
                "RUN_LIMIT_REACHED",
                "The visitor run limit has been reached.",
                { retryAfterSeconds: 3600 },
              );
            store.run("INSERT INTO admissions VALUES(?,?)", admission, now());
          }
          snap = createScopedRun(preset, kind, s, workspace.id, imported);
        });
        json(res, 201, snap);
        return;
      }
      if (path === "/api/v1/invitations/redeem" && req.method === "POST") {
        const b = await body(req);
        auth(req);
        const invitation = store.get(
          "SELECT * FROM invitations WHERE token_hash=?",
          digest(String(b.token)),
        );
        if (!invitation || invitation.used || invitation.expires <= now())
          throw new HttpError(
            422,
            "INVITATION_INVALID",
            "The invitation expired or was already used.",
          );
        tenancy.runAccess(invitation.run_id, s);
        const r = authority.metadata(invitation.run_id);
        if (r.status !== "active" || r.retained_until <= now())
          throw new HttpError(
            409,
            "RUN_REPLACED",
            "Request a new invitation for the current run.",
          );
        store.transaction(() => {
          store.run(
            "UPDATE invitations SET used=1 WHERE token_hash=?",
            invitation.token_hash,
          );
          store.run(
            "INSERT INTO memberships(run_id,actor_id,role) VALUES(?,?,?) ON CONFLICT(run_id,actor_id) DO UPDATE SET role=excluded.role,revoked=0",
            r.id,
            s.actor_id,
            invitation.role,
          );
        });
        activity(r.id);
        json(res, 200, {
          runId: r.id,
          role: invitation.role,
          snapshot: authority.snapshot(r.id),
        });
        return;
      }
      const match = path.match(/^\/api\/v1\/runs\/([^/]+)(?:\/(.*))?$/);
      if (!match)
        throw new HttpError(404, "NOT_FOUND", "This API route was not found.");
      const runId = match[1]!,
        route = match[2] ?? "",
        role = membership(runId, s);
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
        const input = req.method === "GET" ? undefined : await body(req);
        const result = await scanner.http(runId, s, route.slice(8), req.method ?? "GET", url, input, captureNaming(req, tenancy.runAccess(runId, s).id));
        currentAccess(s, runId);
        tenancy.runAccess(runId, s);
        json(res, result.status, result.body);
        return;
      }
      if (route === "context" && req.method === "GET") {
        json(res, 200, runContext(runId, s));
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
        auth(req);
        currentAccess(s, runId, true);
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
            access = tenancy.runAccess(runId, s, true);
          const current = integrations.captureTrainingFlight(
            integrationContext(s, access.id),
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
            saveSimulatorNaming(runId, s, envelope, namingInput(req, s, access.id)());
            store.run("INSERT INTO training_apply_requests VALUES(?,?,?,?,?)", runId, s.actor_id, envelope.operationId, request, JSON.stringify(envelope));
          });
        }
        const pinned = operationalAttribution.read("simulator", runId, s.actor_id, envelope.operationId)?.clientAttribution ?? null;
        const receipt = await command(runId, s, role, envelope, () => pinned);
        json(
          res,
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
        json(res, 200, authority.snapshot(runId));
        return;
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
        json(
          res,
          200,
          operationalHistory(authority, runId, {
            reservationId: url.searchParams.get("reservationId") ?? undefined,
            flightLegId: url.searchParams.get("flightLegId") ?? undefined,
            before: before === null ? undefined : Number(before),
          }, (actorId, operationId) => operationalAttribution.read("simulator", runId, actorId, operationId)?.clientAttribution),
        );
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
        auth(req);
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
        if (currentAccess(s, runId, true) !== "facilitator")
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
        json(res, 200, { status: "restored" });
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
        tenancy.runAccess(old.replacement, s);
        const next = authority.metadata(old.replacement);
        if (next.status !== "active" || next.retained_until <= now())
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
        json(res, 200, {
          runId: next.id,
          role: existing?.role ?? role,
          snapshot: authority.snapshot(next.id),
        });
        return;
      }
      if (route === "presence" && req.method === "POST") {
        json(res, 200, { status: "present" });
        return;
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
        const result = await authority.queue(runId, async () => {
          const effectiveRole = currentAccess(s, runId, true);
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
                  .filter((d) => d.type !== "reader")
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
        json(res, 201, result);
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
              f.flightNumber === q.replace(/^LAB\s*/, "")) &&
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
        json(res, 200, {
          flights: type === "pnr" ? [] : flights,
          reservations: type === "flight" ? [] : reservations,
          passengers: type === "flight" ? [] : passengers,
        });
        return;
      }
      if (route === "commands" && req.method === "POST") {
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
        const result = await command(runId, s, role, envelope, namingInput(req, s, tenancy.runAccess(runId, s).id));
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
        json(
          res,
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
        const access = tenancy.runAccess(runId, s);
        json(res, 200, operationClientAttributionSchema.parse(operationalAttribution.read("simulator", runId, s.actor_id, operationId) ?? {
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
        json(res, receipt.outcome.status === "pending" ? 202 : 200, receipt);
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
        auth(req);
        if (!["airport-agent", "observer"].includes(b.role))
          throw new HttpError(
            422,
            "INVALID_ROLE",
            "Choose airport-agent or observer.",
          );
        if (currentAccess(s, runId, true) !== "facilitator")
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
        json(res, 201, {
          token,
          expiresAt: new Date(expiresAt).toISOString(),
          runId,
          role: b.role,
        });
        return;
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
        store.run(
          "UPDATE memberships SET revoked=1 WHERE run_id=? AND actor_id=?",
          runId,
          actor,
        );
        for (const c of streams.get(runId) ?? [])
          if (c.actorId === actor) c.res.end();
        json(res, 200, { status: "revoked" });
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
          if (currentAccess(s, runId, true) !== "facilitator")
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
        json(res, 201, {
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
        json(res, 200, {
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
          sessionHash: s.token_hash,
          workstationId,
          workspaceVersion: tenancy.runAccess(runId, s).visibilityVersion,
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
    } catch (error) {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (error instanceof HttpError) {
        json(res, error.status, {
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
      console.error(error);
      json(res, 500, {
        error: {
          code: "INTERNAL_ERROR",
          message: "The service could not complete this request.",
        },
      });
    }
  });
  scanner.attach(server, origin, auth);
  const timer = setInterval(() => {
    if (closing) return;
    store.run(
      "DELETE FROM runs WHERE status!=? AND retained_until<=?",
      "active",
      now(),
    );
    store.run("DELETE FROM sessions WHERE expires<=?", now());
    store.run("DELETE FROM previews WHERE run_id NOT IN (SELECT id FROM runs)");
    store.run("DELETE FROM admissions WHERE created<?", now() - 3600000);
    for (const r of store.all<RunMetadata>(
      "SELECT id FROM runs WHERE status=?",
      "active",
    ))
      void authority
        .queue(r.id, async () => {
          const current = store.get<RunMetadata>(
            "SELECT id,status,kind,activity,created,retained_until FROM runs WHERE id=?",
            r.id,
          );
          if (!current || current.status !== "active") return;
          const wall = now();
          if (
            (current.kind === "visitor" &&
              (wall - current.activity >= 3600000 ||
                wall - current.created >= 86400000)) ||
            (current.kind === "staff" && wall >= current.retained_until)
          ) {
            store.run("UPDATE runs SET status=? WHERE id=?", "expired", r.id);
            for (const c of streams.get(r.id) ?? []) c.res.end();
            return;
          }
          const clock = authority.clock(r.id);
          if (wall - current.activity >= 300000 && clock.state === "running") {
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
          } else await authority.pulse(r.id);
        })
        .then(() => schedulerFailures.delete(r.id))
        .catch((error) => {
          schedulerFailures.add(r.id);
          console.error("scheduler", error);
        });
  }, config.schedulerIntervalMs ?? 250);
  timer.unref();
  let closePromise: Promise<void> | undefined;
  const shutdown = async () => {
    closing = true;
    scanner.close();
    customerSchemas.close();
    await integrations.close();
    clearInterval(timer);
    for (const r of store.all<RunMetadata>(
      "SELECT id FROM runs WHERE status=?",
      "active",
    ))
      await authority.queue(r.id, async () => {
        for (const i of store.all("SELECT * FROM intents WHERE run_id=?", r.id))
          await authority.finishIntent(
            r.id,
            i.actor_id,
            JSON.parse(i.envelope),
            i.target,
          );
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
  return {
    server,
    store,
    authority,
    productIdentity,
    close,
    backup: (path: string) => store.backup(path),
  };
}
