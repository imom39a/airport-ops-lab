import { randomUUID } from "node:crypto";
import { isPromise } from "node:util/types";
import {
  RESERVED_AGENT_PROFILE_DESCRIPTORS, AGENT_MANDATE_MAX_DURATION_SECONDS, agentAuthorityTargetSchema,
  agentProfileDescriptorSchema, agentSetupGrantSchema, agentExecutionGrantSchema,
  agentInstallationSchema, agentAuthorizationSchema, agentAuthorizationStopResponseSchema, agentTaskScopeSchema,
  agentDomainConstraintsSchema, delegatedPrincipalReferenceSchema,
  type AgentAuthorityTarget, type AgentProfileDescriptor, type AgentTaskScope,
  type AgentDomainConstraints, type AgentSetupGrant, type AgentExecutionGrant,
  type AgentInstallation, type AgentAuthorization as AgentAuthorizationRecord, type AgentMandate,
  type AgentTaskMode, type AgentExecutionPermission, type DelegatedPrincipalReference,
  type AgentInstallationCreateRequest, type AgentInstallationUpdateRequest,
  type AgentExecutionGrantRequest, type AgentAuthorizationCreateRequest,
  type AgentAuthorizationRenewRequest, type AgentAuthorizationStopRequest,
} from "@airline/contracts";
import { canonical, digest, HttpError } from "../auth.js";
import type { CredentialAuthority } from "../credential-authority.js";
import type { DeploymentOperators } from "../deployment-operators.js";
import type { ProductIdentity } from "../product-identity.js";
import { DEMO_TENANT, DEMO_WORKSPACE, type Tenancy, type WorkspaceAccess } from "../tenancy.js";
import type { Store } from "../store.js";

export interface AgentDomainAuthorization {
  actorId: string;
  authorityTarget: AgentAuthorityTarget;
  scope: AgentTaskScope;
  domainConstraints: AgentDomainConstraints;
  mode: AgentTaskMode;
  permissions: readonly AgentExecutionPermission[];
  effect?: string;
  purpose?: "read" | "original";
  nativeAccess?: WorkspaceAccess;
}

/** Trusted compiled domain policy. No HTTP input can register code or a profile. */
export interface AgentAuthorizationProfile {
  descriptor: AgentProfileDescriptor;
  parseScope(scope: AgentTaskScope): AgentTaskScope;
  parseConstraints(constraints: AgentDomainConstraints): AgentDomainConstraints;
  containsConstraints(parent: AgentDomainConstraints, child: AgentDomainConstraints): boolean;
  authorize(context: AgentDomainAuthorization): true;
  /** Durable domain epochs fence revoke/restore outside the shared native tables. */
  authorityFingerprint?(context: AgentDomainAuthorization): string;
}

interface SetupGrantInput {
  authorityTarget: AgentAuthorityTarget;
  profileIds: string[];
  delegablePermissions: AgentExecutionPermission[];
  domainConstraints: AgentDomainConstraints;
  expectedRevision: number;
  revoked?: boolean;
}
interface AuthorizationRow { record: string; authority_digest: string }
function denied(message = "Current authority does not permit this agent action."): never {
  throw new HttpError(403, "AGENT_AUTHORITY_DENIED", message);
}
function invalid(message: string): never { throw new HttpError(400, "AGENT_INPUT_INVALID", message); }
function conflict(): never { throw new HttpError(409, "AGENT_REVISION_CONFLICT", "Refresh the current authorization revision."); }
function hasThen(value: unknown) {
  return value !== null && (typeof value === "object" || typeof value === "function") && "then" in value;
}
function consumeNativeRejection(value: unknown) {
  // Consume an already-running native Promise without invoking arbitrary thenables.
  if (isPromise(value)) void Promise.prototype.then.call(value, undefined, () => undefined);
}
function rejectAsync(value: unknown) {
  if (hasThen(value)) {
    consumeNativeRejection(value);
    denied("Domain authorization must finish synchronously.");
  }
}
function frozen<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) frozen(child);
    Object.freeze(value);
  }
  return value;
}
const key = (target: AgentAuthorityTarget) => canonical(target);
const parsed = <T>(value: string): T => JSON.parse(value) as T;
const subset = <T>(parent: readonly T[], child: readonly T[]) => child.every(value => parent.includes(value));

const reservedProfiles: readonly AgentAuthorizationProfile[] = RESERVED_AGENT_PROFILE_DESCRIPTORS.map(descriptor => ({
  descriptor,
  parseScope: () => invalid("This reserved profile has no registered scope codec."),
  parseConstraints: input => {
    if (input.constraintTypeId !== "foundation.none" || input.constraintVersion !== 1 || Object.keys(input.payload).length)
      invalid("This reserved profile accepts only the empty foundation.none v1 constraint.");
    return input;
  },
  containsConstraints: (parent, child) => canonical(parent) === canonical(child),
  authorize: () => denied("This reserved profile cannot execute a workflow."),
}));

/**
 * Shared agent authority. The single service writer owns all state and effects.
 * A mandate delegates current account authority; it never retains a human cookie.
 */
export class AgentAuthorization {
  private readonly profiles = new Map<string, AgentAuthorizationProfile>();
  private profileRegistryActive = false;
  constructor(
    private readonly store: Store,
    private readonly identity: ProductIdentity | undefined,
    private readonly tenancy: Tenancy,
    private readonly operators: DeploymentOperators,
    private readonly now: () => number,
    profiles: readonly AgentAuthorizationProfile[] = [],
  ) {
    for (const profile of reservedProfiles) this.profiles.set(profile.descriptor.profileId, profile);
    const registrations = new Set<string>();
    for (const profile of profiles) {
      const descriptor = agentProfileDescriptorSchema.parse(profile.descriptor);
      if (registrations.has(descriptor.profileId)) throw new Error("Compiled agent profile identities must be unique.");
      registrations.add(descriptor.profileId);
      const reserved = this.profiles.get(descriptor.profileId)?.descriptor;
      if (reserved && (reserved.executable || reserved.domainId !== descriptor.domainId || reserved.profileVersion !== descriptor.profileVersion
        || canonical([...reserved.authorityTargetKinds].sort()) !== canonical([...descriptor.authorityTargetKinds].sort())))
        throw new Error("A compiled reserved-profile replacement must preserve its domain, version and exact target kinds.");
      this.profiles.set(descriptor.profileId, { ...profile, descriptor });
    }
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS agent_setup_grants(target TEXT NOT NULL,actor_id TEXT NOT NULL,record TEXT NOT NULL,PRIMARY KEY(target,actor_id));
      CREATE TABLE IF NOT EXISTS agent_installations(id TEXT PRIMARY KEY,target TEXT NOT NULL,record TEXT NOT NULL,UNIQUE(target,record));
      CREATE INDEX IF NOT EXISTS agent_installations_target ON agent_installations(target);
      CREATE TABLE IF NOT EXISTS agent_execution_grants(installation_id TEXT NOT NULL REFERENCES agent_installations(id),actor_id TEXT NOT NULL,record TEXT NOT NULL,PRIMARY KEY(installation_id,actor_id));
      CREATE TABLE IF NOT EXISTS agent_authorizations(id TEXT PRIMARY KEY,installation_id TEXT NOT NULL REFERENCES agent_installations(id),owner_actor_id TEXT NOT NULL,record TEXT NOT NULL,authority_digest TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS agent_authorization_requests(actor_id TEXT NOT NULL,family TEXT NOT NULL,request_id TEXT NOT NULL,digest TEXT NOT NULL,result_id TEXT NOT NULL,PRIMARY KEY(actor_id,family,request_id));
      CREATE TABLE IF NOT EXISTS agent_authorization_audit(id TEXT PRIMARY KEY,actor_realm TEXT NOT NULL,actor_id TEXT NOT NULL,target TEXT NOT NULL,action TEXT NOT NULL,subject_id TEXT NOT NULL,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS agent_native_authority_epochs(kind TEXT NOT NULL,resource_id TEXT NOT NULL,actor_id TEXT NOT NULL,epoch INTEGER NOT NULL,PRIMARY KEY(kind,resource_id,actor_id));
      CREATE TABLE IF NOT EXISTS agent_profile_authority_epochs(profile_id TEXT PRIMARY KEY,descriptor_digest TEXT,epoch INTEGER NOT NULL CHECK(epoch>0));
    `);
    this.installNativeEpochs();
  }

  /** Successful service assembly activates this registry; offline setup does not. */
  activateProfileRegistry() {
    if (this.profileRegistryActive) return;
    this.store.transaction(() => {
      const previous = this.store.all<{ profile_id: string; descriptor_digest: string | null; epoch: number }>(
        "SELECT profile_id,descriptor_digest,epoch FROM agent_profile_authority_epochs");
      const known = new Map(previous.map(row => [row.profile_id, row]));
      for (const row of previous) {
        if (!this.profiles.has(row.profile_id) && row.descriptor_digest !== null)
          this.store.run("UPDATE agent_profile_authority_epochs SET descriptor_digest=NULL,epoch=epoch+1 WHERE profile_id=?", row.profile_id);
      }
      for (const profile of this.profiles.values()) {
        const profileId = profile.descriptor.profileId, descriptorDigest = digest(canonical(profile.descriptor)), old = known.get(profileId);
        if (!old) this.store.run("INSERT INTO agent_profile_authority_epochs VALUES(?,?,1)", profileId, descriptorDigest);
        else if (old.descriptor_digest !== descriptorDigest)
          this.store.run("UPDATE agent_profile_authority_epochs SET descriptor_digest=?,epoch=epoch+1 WHERE profile_id=?", descriptorDigest, profileId);
      }
    });
    this.profileRegistryActive = true;
  }
  private profileEpoch(profile: AgentAuthorizationProfile) {
    const row = this.store.get<{ descriptor_digest: string | null; epoch: number }>(
      "SELECT descriptor_digest,epoch FROM agent_profile_authority_epochs WHERE profile_id=?", profile.descriptor.profileId);
    if (!this.profileRegistryActive || !row || row.descriptor_digest !== digest(canonical(profile.descriptor)))
      denied("The compiled profile is not active in the current service registry.");
    return row.epoch;
  }

  /** Observe committed native changes, including revoke then regrant between calls. */
  private installNativeEpochs() {
    const sources = [
      { table: "product_actor_directory", kind: "account", resource: "'account'", changed: "OLD.enabled<>NEW.enabled" },
      { table: "deployment_operators", kind: "platform", resource: "'platform'", changed: "OLD.revoked<>NEW.revoked OR OLD.version<>NEW.version" },
      { table: "tenant_memberships", kind: "tenant", resource: "tenant_id", changed: "OLD.revoked<>NEW.revoked OR OLD.role<>NEW.role" },
      { table: "workspace_grants", kind: "workspace", resource: "workspace_id", changed: "OLD.revoked<>NEW.revoked OR OLD.version<>NEW.version" },
    ];
    for (const source of sources) {
      if (!this.store.get("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", source.table)) continue;
      for (const operation of ["INSERT", "UPDATE", "DELETE"] as const) {
        const row = operation === "DELETE" ? "OLD" : "NEW";
        const resource = source.resource.startsWith("'") ? source.resource : `${row}.${source.resource}`;
        this.store.db.exec(`CREATE TRIGGER IF NOT EXISTS agent_epoch_${source.table}_${operation.toLowerCase()}
          AFTER ${operation} ON ${source.table} ${operation === "UPDATE" ? `WHEN ${source.changed}` : ""}
          BEGIN INSERT INTO agent_native_authority_epochs VALUES('${source.kind}',${resource},${row}.actor_id,1)
          ON CONFLICT(kind,resource_id,actor_id) DO UPDATE SET epoch=epoch+1; END;`);
      }
    }
  }

  private enabledActor(actorId: string) {
    if (!this.identity?.namedAccount(actorId)?.enabled) denied("An enabled named application account is required.");
  }
  private human(credential: CredentialAuthority) {
    if (credential.reference.realm !== "product") denied("Use named application authentication.");
    const actorId = credential.current().actor_id;
    this.enabledActor(actorId);
    return actorId;
  }
  private target(target: AgentAuthorityTarget) {
    target = agentAuthorityTargetSchema.parse(target);
    if (target.kind === "platform") return;
    if (target.tenantId === DEMO_TENANT) denied("The public demo cannot carry agent authority.");
    this.tenancy.requireTenant(target.tenantId);
    if (!this.store.get("SELECT 1 FROM tenants WHERE id=?", target.tenantId)) denied("This tenant is unavailable.");
    if (target.kind === "workspace") {
      if (target.workspaceId === DEMO_WORKSPACE || this.tenancy.workspace(target.workspaceId).tenant_id !== target.tenantId)
        denied("Use an exact tenant and workspace authority target.");
    }
  }
  private native(actorId: string, target: AgentAuthorityTarget, administration = false): WorkspaceAccess | undefined {
    this.enabledActor(actorId); this.target(target);
    if (target.kind === "platform") {
      if (!this.operators.has(actorId)) denied("An explicit deployment operator grant is required.");
    } else if (target.kind === "tenant") {
      if (administration) this.tenancy.requireAdmin(target.tenantId, actorId);
      else if (!this.store.get("SELECT 1 FROM tenant_memberships WHERE tenant_id=? AND actor_id=? AND revoked=0", target.tenantId, actorId))
        denied("A current tenant membership is required.");
    } else return this.tenancy.access(target.workspaceId, { actor_id: actorId, staff: 0 }, administration ? "admin" : "read");
    return undefined;
  }
  private profile(profileId: string, version?: number) {
    const profile = this.profiles.get(profileId);
    if (!profile || version !== undefined && version !== profile.descriptor.profileVersion)
      invalid("Use a registered compiled profile and its current version.");
    return profile;
  }
  private scope(profile: AgentAuthorizationProfile, input: AgentTaskScope) {
    const original = canonical(input), captured = structuredClone(input);
    const result = profile.parseScope(captured);
    rejectAsync(result);
    const validated = agentTaskScopeSchema.parse(result);
    if (canonical(validated) !== original || canonical(captured) !== original) invalid("The compiled scope codec must preserve the exact strict scope.");
    return validated;
  }
  private constraints(profile: AgentAuthorizationProfile, input: AgentDomainConstraints) {
    const original = canonical(input), captured = structuredClone(input);
    const result = profile.parseConstraints(captured);
    rejectAsync(result);
    const validated = agentDomainConstraintsSchema.parse(result);
    if (canonical(validated) !== original || canonical(captured) !== original) invalid("The compiled constraint codec must preserve the exact strict constraint.");
    return validated;
  }
  private setup(actorId: string, target: AgentAuthorityTarget) {
    this.native(actorId, target, true);
    const row = this.store.get<{ record: string }>("SELECT record FROM agent_setup_grants WHERE target=? AND actor_id=?", key(target), actorId);
    const grant = row && agentSetupGrantSchema.parse(parsed(row.record));
    if (!grant || grant.revoked) denied("An explicit AI setup grant is required for this exact target.");
    return grant;
  }
  private installed(id: string) {
    const row = this.store.get<{ record: string }>("SELECT record FROM agent_installations WHERE id=?", id);
    if (!row) throw new HttpError(404, "AGENT_INSTALLATION_NOT_FOUND", "This installation is unavailable.");
    return agentInstallationSchema.parse(parsed(row.record));
  }
  private execution(actorId: string, installation: AgentInstallation, permission?: AgentExecutionPermission) {
    const nativeAccess = this.native(actorId, installation.authorityTarget);
    const profile = this.profile(installation.profileId, installation.profileVersion);
    this.profileEpoch(profile);
    if (!profile.descriptor.authorityTargetKinds.includes(installation.authorityTarget.kind))
      denied("The current compiled profile does not support this authority target.");
    if (!installation.enabled || !profile.descriptor.executable || !profile.descriptor.admitAuthorization)
      denied("This compiled agent installation is not enabled for execution.");
    const row = this.store.get<{ record: string }>("SELECT record FROM agent_execution_grants WHERE installation_id=? AND actor_id=?", installation.id, actorId);
    const grant = row && agentExecutionGrantSchema.parse(parsed(row.record));
    if (!grant || grant.revoked || key(grant.authorityTarget) !== key(installation.authorityTarget)
      || !subset(profile.descriptor.permissions, grant.permissions) || permission && !grant.permissions.includes(permission))
      denied("An explicit current AI execution grant is required.");
    this.constraints(profile, grant.domainConstraints);
    return { grant, profile, nativeAccess };
  }
  /** Human task control checks explicit AI permission; it creates no agent credential. */
  executionAuthority(credential: CredentialAuthority, installationId: string, permission: AgentExecutionPermission) {
    const actorId = this.human(credential), installation = this.installed(installationId);
    const admitted = this.execution(actorId, installation, permission);
    return { actorId, installation, grant: admitted.grant };
  }
  assertTaskPermission(reference: DelegatedPrincipalReference, permission: AgentExecutionPermission) {
    this.current(reference, permission);
  }

  /** Explicit offline bootstrap. The service writer lease must be held by the caller. */
  installOffline(actorId: string, input: {
    authorityTarget: AgentAuthorityTarget; profileId: string; enabled: boolean;
    permissions: AgentExecutionPermission[]; domainConstraints: AgentDomainConstraints;
    expectedInstallationRevision: number; expectedGrantRevision: number;
  }) {
    return this.store.transaction(() => {
      const setup = this.setup(actorId, input.authorityTarget), profile = this.profile(input.profileId);
      if (!setup.profileIds.includes(input.profileId) || !profile.descriptor.authorityTargetKinds.includes(input.authorityTarget.kind)
        || input.enabled && !profile.descriptor.executable || !subset(setup.delegablePermissions, input.permissions)
        || !subset(profile.descriptor.permissions, input.permissions)) denied();
      this.constraints(profile, setup.domainConstraints); this.constraints(profile, input.domainConstraints);
      const contained = profile.containsConstraints(frozen(structuredClone(setup.domainConstraints)), frozen(structuredClone(input.domainConstraints)));
      rejectAsync(contained); if (contained !== true) denied();
      const row = this.store.all<{ record: string }>("SELECT record FROM agent_installations WHERE target=?", key(input.authorityTarget))
        .map(row => agentInstallationSchema.parse(parsed(row.record))).find(record => record.profileId === input.profileId);
      this.revision(row?.revision ?? 0, input.expectedInstallationRevision);
      const installation = agentInstallationSchema.parse({ contractVersion: 1, id: row?.id ?? randomUUID(), authorityTarget: input.authorityTarget,
        profileId: input.profileId, profileVersion: profile.descriptor.profileVersion, agentActorId: row?.agentActorId ?? randomUUID(),
        enabled: input.enabled, revision: (row?.revision ?? 0) + 1 });
      const old = this.executionGrantRecord(installation.id, actorId);
      this.revision(old?.revision ?? 0, input.expectedGrantRevision);
      const grant = agentExecutionGrantSchema.parse({ contractVersion: 1, authorityTarget: input.authorityTarget, installationId: installation.id,
        actorId, permissions: input.permissions, domainConstraints: input.domainConstraints, revision: (old?.revision ?? 0) + 1, revoked: false });
      this.store.run("INSERT INTO agent_installations VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record", installation.id, key(installation.authorityTarget), JSON.stringify(installation));
      this.store.run("INSERT INTO agent_execution_grants VALUES(?,?,?) ON CONFLICT(installation_id,actor_id) DO UPDATE SET record=excluded.record", installation.id, actorId, JSON.stringify(grant));
      this.audit("offline", actorId, input.authorityTarget, "installation.provisioned", installation.id);
      this.audit("offline", actorId, input.authorityTarget, "execution.granted", actorId);
      return { installation, grant };
    });
  }
  private currentDigest(actorId: string, installation: AgentInstallation, grant: AgentExecutionGrant, profile: AgentAuthorizationProfile,
    scope: AgentTaskScope, mode: AgentTaskMode) {
    const target = installation.authorityTarget;
    const epoch = (kind: string, resource: string) => this.store.get<{ epoch: number }>(
      "SELECT epoch FROM agent_native_authority_epochs WHERE kind=? AND resource_id=? AND actor_id=?", kind, resource, actorId)?.epoch ?? 0;
    const domain = profile.authorityFingerprint?.(frozen(structuredClone({ actorId, authorityTarget: target, scope, mode,
      domainConstraints: grant.domainConstraints, permissions: grant.permissions, nativeAccess: this.native(actorId, target) })));
    rejectAsync(domain);
    if (domain !== undefined && (typeof domain !== "string" || !/^[a-f0-9]{64}$/.test(domain))) denied("Use a synchronous bounded domain authority fingerprint.");
    return digest(canonical({ installation, grant, profile: profile.descriptor, profileEpoch: this.profileEpoch(profile),
      ...(domain === undefined ? {} : { domain }),
      account: [epoch("account", "account"), this.identity?.namedAccount(actorId)?.authorizationRevision],
      native: target.kind === "platform" ? [epoch("platform", "platform")]
        : target.kind === "tenant" ? [epoch("tenant", target.tenantId)]
          : [epoch("tenant", target.tenantId), epoch("workspace", target.workspaceId)],
    }));
  }
  private audit(realm: "product" | "agent" | "offline", actorId: string, target: AgentAuthorityTarget, action: string, subject: string) {
    this.store.run("INSERT INTO agent_authorization_audit VALUES(?,?,?,?,?,?,?)", randomUUID(), realm, actorId, key(target), action, subject, this.now());
  }
  private revision(actual: number, expected: number) { if (actual !== expected) conflict(); }
  private remember<T>(actorId: string, family: string, request: { requestId: string }, mutate: () => { id: string; value: T }, replay: (id: string) => T): T {
    const bodyDigest = digest(canonical(request));
    const prior = this.store.get<{ digest: string; result_id: string }>(
      "SELECT digest,result_id FROM agent_authorization_requests WHERE actor_id=? AND family=? AND request_id=?", actorId, family, request.requestId);
    if (prior) {
      if (prior.digest !== bodyDigest) throw new HttpError(409, "AGENT_REQUEST_CONFLICT", "A request ID cannot be reused with different intent.");
      return replay(prior.result_id);
    }
    const result = mutate();
    this.store.run("INSERT INTO agent_authorization_requests VALUES(?,?,?,?,?)", actorId, family, request.requestId, bodyDigest, result.id);
    return result.value;
  }

  /** Offline operator entry point. This method is never mounted over HTTP. */
  bootstrapSetupGrant(actorId: string, input: SetupGrantInput): AgentSetupGrant {
    return this.store.transaction(() => {
      this.enabledActor(actorId); this.target(input.authorityTarget);
      if (!input.revoked) this.native(actorId, input.authorityTarget, true);
      if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) invalid("Use a nonnegative setup grant revision.");
      for (const profileId of input.profileIds) {
        const profile = this.profile(profileId);
        if (!profile.descriptor.authorityTargetKinds.includes(input.authorityTarget.kind)
          || !subset(profile.descriptor.permissions, input.delegablePermissions)) invalid("The setup grant exceeds the compiled profile ceiling.");
        this.constraints(profile, agentDomainConstraintsSchema.parse(input.domainConstraints));
      }
      const row = this.store.get<{ record: string }>("SELECT record FROM agent_setup_grants WHERE target=? AND actor_id=?", key(input.authorityTarget), actorId);
      const old = row && agentSetupGrantSchema.parse(parsed(row.record));
      this.revision(old?.revision ?? 0, input.expectedRevision);
      const grant = agentSetupGrantSchema.parse({ contractVersion: 1, authorityTarget: input.authorityTarget, actorId,
        profileIds: input.profileIds, delegablePermissions: input.delegablePermissions, domainConstraints: input.domainConstraints,
        revision: (old?.revision ?? 0) + 1, revoked: input.revoked ?? false });
      this.store.run("INSERT INTO agent_setup_grants VALUES(?,?,?) ON CONFLICT(target,actor_id) DO UPDATE SET record=excluded.record", key(grant.authorityTarget), actorId, JSON.stringify(grant));
      this.audit("offline", actorId, grant.authorityTarget, grant.revoked ? "setup.revoked" : "setup.granted", actorId);
      return grant;
    });
  }

  catalog(credential: CredentialAuthority, target: AgentAuthorityTarget) {
    return this.store.transaction(() => {
      const actorId = this.human(credential); this.native(actorId, target);
      const setupRow = this.store.get<{ record: string }>("SELECT record FROM agent_setup_grants WHERE target=? AND actor_id=?", key(target), actorId);
      const setup = setupRow && agentSetupGrantSchema.parse(parsed(setupRow.record));
      const canManage = !!setup && !setup.revoked && (() => { try { this.native(actorId, target, true); return true; } catch { return false; } })();
      const installations = this.store.all<{ record: string }>("SELECT record FROM agent_installations WHERE target=?", key(target))
        .map(row => agentInstallationSchema.parse(parsed(row.record)))
        .filter(installation => canManage && setup!.profileIds.includes(installation.profileId)
          || !!this.store.get("SELECT 1 FROM agent_execution_grants WHERE installation_id=? AND actor_id=?", installation.id, actorId));
      const permissions = new Set<AgentExecutionPermission | "ai.installations.manage">();
      if (canManage) permissions.add("ai.installations.manage");
      for (const installation of installations) {
        try { for (const permission of this.execution(actorId, installation).grant.permissions) permissions.add(permission); } catch { /* No implicit execution. */ }
      }
      return { contractVersion: 1 as const, authorityTarget: target,
        profiles: [...this.profiles.values()].map(profile => profile.descriptor).filter(profile => profile.authorityTargetKinds.includes(target.kind)),
        installations, permissions: [...permissions] };
    });
  }
  createInstallation(credential: CredentialAuthority, input: AgentInstallationCreateRequest) {
    return this.store.transaction(() => {
      const actorId = this.human(credential), setup = this.setup(actorId, input.authorityTarget);
      const profile = this.profile(input.profileId, input.profileVersion);
      if (!setup.profileIds.includes(input.profileId) || !profile.descriptor.authorityTargetKinds.includes(input.authorityTarget.kind)) denied();
      return this.remember(actorId, "installation.create", input, () => {
        const duplicate = this.store.all<{ record: string }>("SELECT record FROM agent_installations WHERE target=?", key(input.authorityTarget))
          .some(row => parsed<AgentInstallation>(row.record).profileId === input.profileId);
        if (duplicate) throw new HttpError(409, "AGENT_INSTALLATION_EXISTS", "This target already has an installation for the profile.");
        const installation = agentInstallationSchema.parse({ contractVersion: 1, id: randomUUID(), authorityTarget: input.authorityTarget,
          profileId: input.profileId, profileVersion: input.profileVersion, agentActorId: randomUUID(), enabled: false, revision: 1 });
        this.store.run("INSERT INTO agent_installations VALUES(?,?,?)", installation.id, key(input.authorityTarget), JSON.stringify(installation));
        this.audit("product", actorId, input.authorityTarget, "installation.created", installation.id);
        return { id: installation.id, value: installation };
      }, id => this.installation(credential, id));
    });
  }
  installation(credential: CredentialAuthority, id: string) {
    const actorId = this.human(credential), installation = this.installed(id);
    if (!this.setup(actorId, installation.authorityTarget).profileIds.includes(installation.profileId)) denied();
    return installation;
  }
  updateInstallation(credential: CredentialAuthority, id: string, input: AgentInstallationUpdateRequest) {
    return this.store.transaction(() => {
      const actorId = this.human(credential), installation = this.installed(id), setup = this.setup(actorId, installation.authorityTarget);
      if (!setup.profileIds.includes(installation.profileId)) denied();
      return this.remember(actorId, `installation.update:${id}`, input, () => {
        this.revision(installation.revision, input.expectedRevision);
        if (input.enabled && !this.profile(installation.profileId, installation.profileVersion).descriptor.executable)
          throw new HttpError(409, "AGENT_PROFILE_NOT_READY", "Register the domain adapter before enabling this profile.");
        const updated = { ...installation, enabled: input.enabled, revision: installation.revision + 1 };
        this.store.run("UPDATE agent_installations SET record=? WHERE id=?", JSON.stringify(updated), id);
        this.audit("product", actorId, updated.authorityTarget, input.enabled ? "installation.enabled" : "installation.disabled", id);
        return { id, value: updated };
      }, () => this.installation(credential, id));
    });
  }
  grants(credential: CredentialAuthority, installationId: string) {
    const installation = this.installation(credential, installationId);
    return { grants: this.store.all<{ record: string }>("SELECT record FROM agent_execution_grants WHERE installation_id=?", installation.id)
      .map(row => agentExecutionGrantSchema.parse(parsed(row.record))) };
  }
  setExecutionGrant(credential: CredentialAuthority, installationId: string, recipient: string, input: AgentExecutionGrantRequest) {
    return this.store.transaction(() => {
      const actorId = this.human(credential), installation = this.installed(installationId), setup = this.setup(actorId, installation.authorityTarget);
      this.native(recipient, installation.authorityTarget);
      const profile = this.profile(installation.profileId, installation.profileVersion);
      if (!setup.profileIds.includes(installation.profileId) || !subset(setup.delegablePermissions, input.permissions)
        || !subset(profile.descriptor.permissions, input.permissions)) denied("The grant exceeds this manager's delegable AI permissions.");
      this.constraints(profile, setup.domainConstraints);
      this.constraints(profile, input.domainConstraints);
      const contained = profile.containsConstraints(frozen(structuredClone(setup.domainConstraints)), frozen(structuredClone(input.domainConstraints)));
      rejectAsync(contained);
      if (contained !== true) denied("The grant exceeds this manager's domain constraints.");
      return this.remember(actorId, `execution.grant:${installationId}:${recipient}`, input, () => {
        const previous = this.executionGrantRecord(installationId, recipient);
        this.revision(previous?.revision ?? 0, input.expectedRevision);
        const grant = agentExecutionGrantSchema.parse({ contractVersion: 1, authorityTarget: installation.authorityTarget, installationId,
          actorId: recipient, permissions: input.permissions, domainConstraints: input.domainConstraints, revision: (previous?.revision ?? 0) + 1, revoked: false });
        this.store.run("INSERT INTO agent_execution_grants VALUES(?,?,?) ON CONFLICT(installation_id,actor_id) DO UPDATE SET record=excluded.record", installationId, recipient, JSON.stringify(grant));
        this.audit("product", actorId, installation.authorityTarget, "execution.granted", recipient);
        return { id: recipient, value: grant };
      }, () => this.executionGrantRecord(installationId, recipient)!);
    });
  }
  private executionGrantRecord(installationId: string, actorId: string) {
    const row = this.store.get<{ record: string }>("SELECT record FROM agent_execution_grants WHERE installation_id=? AND actor_id=?", installationId, actorId);
    return row && agentExecutionGrantSchema.parse(parsed(row.record));
  }
  revokeExecutionGrant(credential: CredentialAuthority, installationId: string, recipient: string, input: AgentAuthorizationStopRequest) {
    return this.store.transaction(() => {
      const actorId = this.human(credential), installation = this.installed(installationId), setup = this.setup(actorId, installation.authorityTarget);
      if (!setup.profileIds.includes(installation.profileId)) denied();
      return this.remember(actorId, `execution.revoke:${installationId}:${recipient}`, input, () => {
        const previous = this.executionGrantRecord(installationId, recipient);
        if (!previous) denied("This execution grant is unavailable.");
        this.revision(previous.revision, input.expectedRevision);
        const grant = { ...previous, revoked: true, revision: previous.revision + 1 };
        this.store.run("UPDATE agent_execution_grants SET record=? WHERE installation_id=? AND actor_id=?", JSON.stringify(grant), installationId, recipient);
        this.audit("product", actorId, installation.authorityTarget, "execution.revoked", recipient);
        return { id: recipient, value: grant };
      }, () => this.executionGrantRecord(installationId, recipient)!);
    });
  }

  private mandate(id: string, target: AgentAuthorityTarget, scopeDigest: string, owner: string, revision: number, generation: number,
    input: { mode: AgentTaskMode; allowedEffects: string[]; durationSeconds: number }, profile: AgentAuthorizationProfile): AgentMandate {
    if (!Number.isSafeInteger(input.durationSeconds) || input.durationSeconds < 1 || input.durationSeconds > AGENT_MANDATE_MAX_DURATION_SECONDS
      || input.mode === "investigate" && input.allowedEffects.length || !subset(profile.descriptor.allowedEffects, input.allowedEffects))
      invalid("Use a bounded mandate within the compiled effect ceiling.");
    const issued = this.now();
    return { contractVersion: 1, id: randomUUID(), taskId: id, authorityTarget: target, scopeDigest, delegatorActorId: owner,
      mode: input.mode, allowedEffects: input.allowedEffects, issuedAt: new Date(issued).toISOString(),
      expiresAt: new Date(issued + input.durationSeconds * 1000).toISOString(), revision, taskGeneration: generation, state: "active" };
  }
  private domain(actorId: string, installation: AgentInstallation, scope: AgentTaskScope, mode: AgentTaskMode, effect?: string, purpose?: "read" | "original") {
    const admitted = this.execution(actorId, installation);
    this.scope(admitted.profile, agentTaskScopeSchema.parse(scope));
    let decision: unknown;
    try {
      decision = admitted.profile.authorize(frozen(structuredClone({ actorId, authorityTarget: installation.authorityTarget, scope, mode,
        domainConstraints: admitted.grant.domainConstraints, permissions: admitted.grant.permissions,
        nativeAccess: admitted.nativeAccess, ...(effect === undefined ? {} : { effect }), ...(purpose === undefined ? {} : { purpose }) })));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      denied("The compiled domain policy could not authorize this action.");
    }
    rejectAsync(decision);
    if (decision !== true) denied("The compiled domain policy did not authorize this action.");
    return admitted;
  }
  createAuthorization(credential: CredentialAuthority, input: AgentAuthorizationCreateRequest) {
    return this.store.transaction(() => {
      const actorId = this.human(credential), installation = this.installed(input.installationId);
      if (key(installation.authorityTarget) !== key(input.authorityTarget)) denied("The task target must equal its installation target.");
      const admitted = this.execution(actorId, installation, "ai.tasks.create");
      if (!admitted.grant.permissions.includes("ai.tasks.read")) denied("Current task read permission is required for an authorization view.");
      if (input.mode === "resolve" && !admitted.grant.permissions.includes("ai.tasks.delegate")) denied();
      const scope = this.scope(admitted.profile, agentTaskScopeSchema.parse(input.scope));
      this.domain(actorId, installation, scope, input.mode);
      return this.remember(actorId, `authorization.create:${installation.id}`, input, () => {
        const id = randomUUID(), scopeDigest = digest(canonical(scope));
        const mandate = this.mandate(id, input.authorityTarget, scopeDigest, actorId, 1, 1, input, admitted.profile);
        const authorization = agentAuthorizationSchema.parse({ contractVersion: 1, id, authorityTarget: input.authorityTarget,
          installationId: installation.id, profileId: installation.profileId, profileVersion: installation.profileVersion,
          agentActorId: installation.agentActorId, scope, scopeDigest, createdByActorId: actorId, ownerActorId: actorId,
          authorizationState: "active", revision: 1, generation: 1, mandate, createdAt: mandate.issuedAt, updatedAt: mandate.issuedAt });
        this.store.run("INSERT INTO agent_authorizations VALUES(?,?,?,?,?)", id, installation.id, actorId, JSON.stringify(authorization),
          this.currentDigest(actorId, installation, admitted.grant, admitted.profile, scope, input.mode));
        this.audit("product", actorId, input.authorityTarget, "mandate.issued", id);
        return { id, value: authorization };
      }, id => this.authorization(credential, id));
    });
  }
  private saved(id: string) {
    const row = this.store.get<AuthorizationRow>("SELECT record,authority_digest FROM agent_authorizations WHERE id=?", id);
    if (!row) throw new HttpError(404, "AGENT_AUTHORIZATION_NOT_FOUND", "This task authorization is unavailable.");
    return { authorization: agentAuthorizationSchema.parse(parsed(row.record)), digest: row.authority_digest };
  }
  private owner(credential: CredentialAuthority, authorization: AgentAuthorizationRecord) {
    const actorId = this.human(credential);
    if (actorId !== authorization.ownerActorId) denied("This authorization belongs to another named actor.");
    this.native(actorId, authorization.authorityTarget);
    return actorId;
  }
  authorization(credential: CredentialAuthority, id: string, purpose: "read" | "original" = "read") {
    const saved = this.saved(id), authorization = saved.authorization, actorId = this.owner(credential, authorization);
    const installation = this.installed(authorization.installationId), admitted = this.execution(actorId, installation, "ai.tasks.read");
    this.domain(actorId, installation, authorization.scope, authorization.mandate.mode, undefined, purpose);
    if (authorization.authorizationState !== "active") return authorization;
    const expired = Date.parse(authorization.mandate.expiresAt) <= this.now();
    if (expired || saved.digest !== this.currentDigest(actorId, installation, admitted.grant, admitted.profile, authorization.scope, authorization.mandate.mode))
      return { ...authorization, authorizationState: "revoked" as const, mandate: { ...authorization.mandate, state: expired ? "expired" as const : "revoked" as const } };
    return authorization;
  }
  /** Exact original reads retain current read authority, independently of an expired mandate. */
  admitOriginalRead(credential: CredentialAuthority, id: string) {
    const authorization = this.authorization(credential, id, "original");
    const witness = () => {
      const actorId = this.owner(credential, authorization), installation = this.installed(authorization.installationId);
      const admitted = this.execution(actorId, installation, "ai.tasks.read");
      return this.currentDigest(actorId, installation, admitted.grant, admitted.profile, authorization.scope, authorization.mandate.mode);
    };
    const before = witness();
    return { authorization, witness: before, current: () => {
      this.authorization(credential, id, "original"); credential.current();
      if (witness() !== before)
        throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "Current read authority changed during this original read.");
    } };
  }
  renewAuthorization(credential: CredentialAuthority, id: string, input: AgentAuthorizationRenewRequest) {
    return this.store.transaction(() => {
      const saved = this.saved(id), old = saved.authorization, actorId = this.owner(credential, old), installation = this.installed(old.installationId);
      const admitted = this.execution(actorId, installation, "ai.tasks.delegate");
      if (!admitted.grant.permissions.includes("ai.tasks.read")) denied("Current task read permission is required for an authorization view.");
      this.domain(actorId, installation, old.scope, input.mode);
      return this.remember(actorId, `authorization.renew:${id}`, input, () => {
        this.revision(old.revision, input.expectedRevision);
        const mandate = this.mandate(id, old.authorityTarget, old.scopeDigest, actorId, old.mandate.revision + 1, old.generation + 1, input, admitted.profile);
        const updated = agentAuthorizationSchema.parse({ ...old, mandate, authorizationState: "active", revision: old.revision + 1,
          generation: old.generation + 1, updatedAt: mandate.issuedAt });
        this.store.run("UPDATE agent_authorizations SET record=?,authority_digest=? WHERE id=?", JSON.stringify(updated),
          this.currentDigest(actorId, installation, admitted.grant, admitted.profile, old.scope, input.mode), id);
        this.audit("product", actorId, old.authorityTarget, "mandate.renewed", id);
        return { id, value: updated };
      }, () => this.authorization(credential, id));
    });
  }
  stopAuthorization(credential: CredentialAuthority, id: string, input: AgentAuthorizationStopRequest) {
    return this.store.transaction(() => {
      const old = this.saved(id).authorization, actorId = this.owner(credential, old);
      return this.remember(actorId, `authorization.stop:${id}`, input, () => {
        this.revision(old.revision, input.expectedRevision);
        const updated = agentAuthorizationSchema.parse({ ...old, authorizationState: "stopped", revision: old.revision + 1,
          generation: old.generation + 1, mandate: { ...old.mandate, state: "revoked" }, updatedAt: new Date(this.now()).toISOString() });
        this.store.run("UPDATE agent_authorizations SET record=? WHERE id=?", JSON.stringify(updated), id);
        this.audit("product", actorId, old.authorityTarget, "mandate.stopped", id);
        const acknowledgment = this.stopAcknowledgment(updated);
        return { id: JSON.stringify(acknowledgment), value: acknowledgment };
      }, original => agentAuthorizationStopResponseSchema.parse(parsed(original)));
    });
  }
  private stopAcknowledgment(authorization: AgentAuthorizationRecord) {
    return agentAuthorizationStopResponseSchema.parse({ contractVersion: 1, id: authorization.id, authorizationState: authorization.authorizationState,
      revision: authorization.revision, generation: authorization.generation });
  }

  /** Internal admission reference, not an HTTP credential or a new login realm. */
  controlSnapshot(taskId: string) { return this.saved(taskId).authorization; }
  taskPermissions(credential: CredentialAuthority, taskId: string) { const task = this.saved(taskId).authorization; const actorId = this.owner(credential, task); return this.execution(actorId, this.installed(task.installationId), "ai.tasks.read").grant.permissions; }
  admitScope(credential: CredentialAuthority, installationId: string, permission: AgentExecutionPermission) { return this.execution(this.human(credential), this.installed(installationId), permission).grant; }
  admitResolvedScope(credential: CredentialAuthority, installationId: string, permission: AgentExecutionPermission, input: AgentTaskScope) {
    const actorId = this.human(credential), installation = this.installed(installationId), admitted = this.execution(actorId, installation, permission);
    const scope = this.scope(admitted.profile, input); this.domain(actorId, installation, scope, "investigate"); return scope;
  }
  authorizeTask(taskId: string): DelegatedPrincipalReference {
    const authorization = this.saved(taskId).authorization;
    const reference = delegatedPrincipalReferenceSchema.parse({ realm: "agent", authorityTarget: authorization.authorityTarget,
      installationId: authorization.installationId, agentActorId: authorization.agentActorId, taskId,
      mandateId: authorization.mandate.id, mandateRevision: authorization.mandate.revision, taskGeneration: authorization.generation });
    this.current(reference);
    return Object.freeze(reference);
  }
  private current(reference: DelegatedPrincipalReference, permission?: AgentExecutionPermission, effect?: string) {
    const validated = delegatedPrincipalReferenceSchema.safeParse(reference);
    if (!validated.success) denied("Use an internal admitted agent reference.");
    const saved = this.saved(reference.taskId), task = saved.authorization;
    if (reference.installationId !== task.installationId || reference.agentActorId !== task.agentActorId
      || key(reference.authorityTarget) !== key(task.authorityTarget) || reference.mandateId !== task.mandate.id
      || reference.mandateRevision !== task.mandate.revision || reference.taskGeneration !== task.generation
      || task.authorizationState !== "active" || task.mandate.state !== "active" || task.mandate.taskGeneration !== task.generation
      || Date.parse(task.mandate.expiresAt) <= this.now()) denied("This task mandate ended or was replaced.");
    const installation = this.installed(task.installationId), admitted = this.execution(task.ownerActorId, installation, permission);
    if (installation.agentActorId !== task.agentActorId || installation.profileId !== task.profileId
      || installation.profileVersion !== task.profileVersion || key(installation.authorityTarget) !== key(task.authorityTarget)
      || digest(canonical(task.scope)) !== task.scopeDigest
      || saved.digest !== this.currentDigest(task.ownerActorId, installation, admitted.grant, admitted.profile, task.scope, task.mandate.mode))
      denied("The original delegated authority changed. Issue an explicit new mandate.");
    if (effect !== undefined && (task.mandate.mode !== "resolve" || !task.mandate.allowedEffects.includes(effect)
      || !admitted.profile.descriptor.allowedEffects.includes(effect) || !admitted.grant.permissions.includes("ai.tasks.delegate")))
      denied("This effect is outside the task mandate.");
    this.domain(task.ownerActorId, installation, task.scope, task.mandate.mode, effect);
    return task;
  }
  async readDelegated<T>(reference: DelegatedPrincipalReference, permission: AgentExecutionPermission, read: () => Promise<T>): Promise<T> {
    this.current(reference, permission);
    const result = await read();
    // A read may await a source. Recheck before returning any protected bytes.
    this.current(reference, permission);
    return result;
  }
  async executeDelegated<T>(reference: DelegatedPrincipalReference, effect: string,
    prepare: () => Promise<() => T & (T extends PromiseLike<unknown> ? never : unknown)>): Promise<T> {
    this.current(reference, undefined, effect);
    // Preparation has no effect. Only the synchronous callback can commit local IO.
    const commit = await prepare();
    if (typeof commit !== "function") invalid("A domain effect must provide a synchronous commit callback.");
    if (Object.prototype.toString.call(commit) !== "[object Function]")
      invalid("A domain effect must not start an async or generator callback.");
    return this.store.transaction(() => {
      const task = this.current(reference, undefined, effect);
      const result = commit();
      if (hasThen(result)) {
        consumeNativeRejection(result);
        invalid("A domain effect must finish synchronously.");
      }
      this.audit("agent", task.agentActorId, task.authorityTarget, effect, task.id);
      return result;
    });
  }
}
