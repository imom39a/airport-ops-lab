import { customerInstallationSchema, schemaBundleSchema, schemaGrantRequestSchema, type CustomerInstallation, type CustomerProjection, type CustomerRegistry, type CustomerSchemaContext, type ProductWorkspace, type SchemaBundle, type SchemaGrant, type SchemaGrantRequest } from "@airline/contracts";
import { createCustomerSchemaClient, customerFieldPermission, customerFieldRights, initialCustomerFieldDraft, OperationalContext, prepareCustomerFieldBundle, RequestError, type ContextLease, type CustomerFieldDraft, type OperationalTransport } from "@airline/operational-client";

export interface SchemaAdministrationState {
  context: CustomerSchemaContext | null; registry: CustomerRegistry | null; namespace: string; draft: CustomerFieldDraft;
  fieldVersion: number; loading: boolean; pending: boolean; problem: string; message: string; preview: CustomerProjection | null;
  grants: SchemaGrant[]; permissionDraft: PermissionDraft; permissionVersion: number; permissionDirty: boolean; permissionPending: boolean;
  permissionOriginal: PermissionOriginal | null; permissionStorageProblem: boolean;
  publicationOriginal: PublicationOriginal | null; publicationStorageProblem: boolean;
}
interface PermissionDraft { actorId: string; permissions: string[]; airlines: string; stations: string }
interface PermissionOriginal { contextKey: string; namespace: string; installationId: string; input: SchemaGrantRequest; expectedVersion: number; phase: "grant" | "revoke"; draftVersion: number }
interface PublicationOriginal { contextKey: string; installation: CustomerInstallation; expectedActiveRevision: number; bundle: SchemaBundle; phase: "permissions" | "draft" | "publication"; fieldVersion: number; label: string }
const contextIdentity = (context: CustomerSchemaContext) => JSON.stringify([context.installation, context.canAdmin, context.permissions, context.permissionRevision, context.sourceGeneration, context.activeRevision]);
const permissionOriginalKey = (context: ContextLease["context"]) => JSON.stringify([context.realm, context.actorId, context.credentialReference, context.tenantId, context.workspaceId]);

/** One schema owner for this mounted realm/workspace. Configuration writes are never auto-retried. */
export class SchemaAdministrationController {
  private state: SchemaAdministrationState;
  private readonly listeners = new Set<() => void>();
  private readonly parent: ContextLease;
  private readonly scope: OperationalContext;
  private readonly api: ReturnType<typeof createCustomerSchemaClient>;
  private closed = false;
  private readSequence = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private permissionActionSequence = 0;
  private readonly permissionStorageKey: string;
  private readonly publicationStorageKey: string;
  constructor(private readonly options: { workspace: ProductWorkspace; transport: OperationalTransport; capture: () => ContextLease; refreshAccess: () => Promise<void>; storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> }) {
    this.parent = options.capture();
    this.scope = new OperationalContext({ ...this.parent.context, runId: null, moduleId: "customer-fields" });
    this.api = createCustomerSchemaClient(options.transport, options.workspace.id);
    this.permissionStorageKey = `schema-grant-original:${permissionOriginalKey(this.parent.context)}`;
    this.publicationStorageKey = `schema-publication-original:${permissionOriginalKey(this.parent.context)}`;
    this.state = { context: null, registry: null, namespace: "", draft: initialCustomerFieldDraft(), fieldVersion: 0, loading: true, pending: false, problem: "", message: "", preview: null,
      grants: [], permissionDraft: { actorId: this.parent.context.actorId ?? "", permissions: [], airlines: options.workspace.airlines.join(", "), stations: options.workspace.stations.join(", ") }, permissionVersion: 0, permissionDirty: false, permissionPending: false, permissionOriginal: null, permissionStorageProblem: false, publicationOriginal: null, publicationStorageProblem: false };
    const stored = options.storage.getItem(this.permissionStorageKey);
    if (stored) {
      try {
        if (stored.length > 65536) throw Error("Stored grant is too large.");
        const original = JSON.parse(stored) as PermissionOriginal;
        original.input = schemaGrantRequestSchema.parse(original.input);
        if (original.contextKey !== permissionOriginalKey(this.parent.context) || !["grant", "revoke"].includes(original.phase) || !Number.isSafeInteger(original.expectedVersion) || original.expectedVersion < 1 || typeof original.namespace !== "string" || typeof original.installationId !== "string") throw Error("Stored grant context is invalid.");
        this.state.permissionOriginal = original;
      } catch { this.state.permissionStorageProblem = true; }
    }
    try {
      const storedPublication = options.storage.getItem(this.publicationStorageKey);
      if (storedPublication) {
        if (new TextEncoder().encode(storedPublication).length > 2 * 1024 * 1024 + 8192) throw Error("Stored publication is too large.");
        const original = JSON.parse(storedPublication) as PublicationOriginal;
        original.bundle = schemaBundleSchema.parse(original.bundle);
        original.installation = customerInstallationSchema.parse(original.installation);
        if (original.contextKey !== permissionOriginalKey(this.parent.context) || original.bundle.tenantId !== options.workspace.tenantId || !["permissions", "draft", "publication"].includes(original.phase)
          || !Number.isSafeInteger(original.expectedActiveRevision) || original.expectedActiveRevision < 0 || original.bundle.revision <= original.expectedActiveRevision
          || !Number.isSafeInteger(original.fieldVersion) || original.fieldVersion < 0 || typeof original.label !== "string" || original.label.length > 160) throw Error("Stored publication context is invalid.");
        this.state.publicationOriginal = original;
      }
    } catch { this.state.publicationStorageProblem = true; }
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<SchemaAdministrationState>) { if (this.closed) return; this.state = { ...this.state, ...patch }; for (const listener of this.listeners) listener(); }
  private capture(): ContextLease {
    const parent = this.options.capture(), local = this.scope.capture();
    return { context: local.context, signal: AbortSignal.any([parent.signal, local.signal]), isCurrent: () => !this.closed && parent.isCurrent() && local.isCurrent() };
  }
  updateField = (patch: Partial<CustomerFieldDraft>) => { this.publish({ draft: { ...this.state.draft, ...patch }, fieldVersion: this.state.fieldVersion + 1, preview: null }); };
  updatePermission = (patch: Partial<PermissionDraft>) => { this.publish({ permissionDraft: { ...this.state.permissionDraft, ...patch }, permissionVersion: this.state.permissionVersion + 1, permissionDirty: true }); };
  choosePermissionActor = (actorId: string) => {
    const current = this.state.grants.find(grant => grant.actorId === actorId && !grant.revoked);
    this.publish({ permissionDraft: { actorId, permissions: [...(current?.permissions ?? [])], airlines: (current?.airlines ?? this.options.workspace.airlines).join(", "), stations: (current?.stations ?? this.options.workspace.stations).join(", ") }, permissionVersion: this.state.permissionVersion + 1, permissionDirty: false });
  };
  chooseInstallation = (namespace: string) => {
    this.readSequence++;
    this.permissionActionSequence++;
    this.scope.replace({ ...this.options.capture().context, runId: null, moduleId: "customer-fields", installationId: namespace });
    this.publish({ namespace, context: null, registry: null, grants: [], preview: null, pending: false, permissionPending: false, permissionDirty: false, permissionDraft: { ...this.state.permissionDraft, permissions: [], airlines: this.options.workspace.airlines.join(", "), stations: this.options.workspace.stations.join(", ") }, problem: "", message: "" });
    void this.refresh();
  };
  private install(context: CustomerSchemaContext, registry: CustomerRegistry | null, grants: SchemaGrant[]) {
    if (this.options.transport.realm === "named" && (context.permissionRevision === undefined || context.sourceGeneration === undefined)) throw Error("Current schema permission and source revisions are unavailable. Refresh access.");
    const parent = this.options.capture();
    this.scope.replace({ ...parent.context, runId: null, moduleId: "customer-fields", installationId: context.installation.id,
      sourceGeneration: context.sourceGeneration ?? parent.context.sourceGeneration,
      visibilityVersion: JSON.stringify([parent.context.visibilityVersion, context.permissionRevision, context.canAdmin]) });
    const currentGrant = grants.find(grant => grant.actorId === this.state.permissionDraft.actorId && !grant.revoked);
    const permissionDraft = this.state.permissionDirty ? this.state.permissionDraft : { actorId: this.state.permissionDraft.actorId, permissions: [...(currentGrant?.permissions ?? [])], airlines: (currentGrant?.airlines ?? this.options.workspace.airlines).join(", "), stations: (currentGrant?.stations ?? this.options.workspace.stations).join(", ") };
    this.publish({ context, registry, grants, permissionDraft, loading: false });
  }
  refresh = async () => {
    const sequence = ++this.readSequence, lease = this.capture(), namespace = this.state.namespace;
    this.publish({ loading: true, preview: null });
    try {
      const context = await this.api.context(lease, namespace);
      const registry = context.canAdmin ? await this.api.registry(lease, context.installation.namespace) : null;
      const grants = context.canAdmin ? await this.api.grants(lease, context.installation.namespace) : { grants: [] };
      const current = await this.api.context(lease, context.installation.namespace);
      if (!lease.isCurrent() || sequence !== this.readSequence) return;
      if (contextIdentity(current) !== contextIdentity(context) || registry && registry.activeRevision !== current.activeRevision) throw Error("Schema access changed during refresh. Review the current context.");
      this.install(current, registry, grants.grants);
      this.publish({ problem: "" });
    } catch (failure) {
      if (!lease.isCurrent() || sequence !== this.readSequence) return;
      this.publish({ context: null, registry: null, grants: [], preview: null, loading: false, problem: failure instanceof Error ? failure.message : "Schema administration could not be refreshed." });
      if (failure instanceof RequestError && [401, 403, 404, 409].includes(failure.status)) await this.options.refreshAccess();
    } finally { if (!this.closed && sequence === this.readSequence) this.publish({ loading: false }); }
  };
  async start() {
    this.parent.signal.addEventListener("abort", this.dispose, { once: true });
    if (!this.parent.isCurrent()) { this.dispose(); return; }
    await this.refresh();
    if (!this.closed) this.watch();
  }
  private watch() {
    this.timer = setTimeout(async () => {
      const lease = this.capture();
      try {
        const current = await this.api.context(lease, this.state.namespace);
        if (lease.isCurrent() && (!this.state.context || contextIdentity(current) !== contextIdentity(this.state.context))) await this.refresh();
      } catch (failure) {
        if (lease.isCurrent()) { this.publish({ context: null, registry: null, grants: [], preview: null }); await this.refresh(); }
      } finally { if (!this.closed) this.watch(); }
    }, 1000);
  }
  private prepare() {
    const { context, registry, draft } = this.state;
    if (!context?.canAdmin || !registry) throw Error("Current schema administration is required.");
    const workspace = this.options.workspace;
    return { context, registry, draft: { ...draft }, version: this.state.fieldVersion,
      bundle: prepareCustomerFieldBundle(draft, { tenantId: workspace.tenantId, workspaceId: workspace.id, airlines: workspace.airlines, stations: workspace.stations, installation: context.installation, registry, bundleId: crypto.randomUUID() }) };
  }
  private retainPermission(original: PermissionOriginal | null) {
    if (original) this.options.storage.setItem(this.permissionStorageKey, JSON.stringify(original));
    else this.options.storage.removeItem(this.permissionStorageKey);
    this.publish({ permissionOriginal: original });
  }
  private retainPublication(original: PublicationOriginal | null) {
    if (original) this.options.storage.setItem(this.publicationStorageKey, JSON.stringify(original));
    else this.options.storage.removeItem(this.publicationStorageKey);
    this.publish({ publicationOriginal: original });
  }
  private permissionInput() {
    const draft = this.state.permissionDraft, scopes = (value: string) => value.split(",").map(scope => scope.trim()).filter(Boolean);
    return schemaGrantRequestSchema.parse({ actorId: draft.actorId, permissions: [...draft.permissions], airlines: scopes(draft.airlines), stations: scopes(draft.stations) });
  }
  private changePermission = async (phase: PermissionOriginal["phase"]) => {
    if (this.state.permissionPending || this.state.permissionOriginal || this.state.permissionStorageProblem) return;
    const context = this.state.context;
    if (!context?.canAdmin) return;
    const lease = this.capture(), action = ++this.permissionActionSequence;
    this.publish({ permissionPending: true, problem: "", message: "" });
    try {
      const prior = this.state.grants.find(grant => grant.actorId === this.state.permissionDraft.actorId);
      if (phase === "revoke" && (!prior || prior.revoked)) throw Error("A current saved installation grant is required for revocation.");
      const input = phase === "grant" ? this.permissionInput() : schemaGrantRequestSchema.parse({
        actorId: prior!.actorId, permissions: [...prior!.permissions], airlines: [...prior!.airlines], stations: [...prior!.stations],
      });
      const original: PermissionOriginal = { contextKey: permissionOriginalKey(lease.context), namespace: context.installation.namespace, installationId: context.installation.id, input, expectedVersion: (prior?.version ?? 0) + 1, phase, draftVersion: this.state.permissionVersion };
      this.retainPermission(original);
      if (phase === "grant") {
        const result = await this.api.grant(lease, original.namespace, input);
        if (!lease.isCurrent()) return;
        if (result.version !== original.expectedVersion || result.revoked || JSON.stringify({ actorId: result.actorId, permissions: result.permissions, airlines: result.airlines, stations: result.stations }) !== JSON.stringify(input)) throw Error("The grant reply does not identify the captured permission request. Read back the current installation.");
      } else {
        await this.api.revokeGrant(lease, original.namespace, input.actorId);
        if (!lease.isCurrent()) return;
      }
      this.retainPermission(null);
      if (this.state.permissionVersion === original.draftVersion && this.state.permissionDraft.actorId === input.actorId) this.publish({ permissionDirty: false });
      this.publish({ preview: null, message: phase === "grant" ? "Field permissions saved." : "Installation permissions revoked." });
      await this.refresh();
    } catch (failure) {
      if (lease.isCurrent()) this.publish({ problem: this.state.permissionOriginal ? "The captured permission request is unresolved. Read back its installation before another save." : failure instanceof Error ? failure.message : "The permission request could not be prepared." });
    } finally { if (!this.closed && action === this.permissionActionSequence) this.publish({ permissionPending: false }); }
  };
  savePermissions = () => this.changePermission("grant");
  revokePermissions = () => this.changePermission("revoke");
  readBackPermissions = async () => {
    const original = this.state.permissionOriginal;
    if (!original || this.state.permissionPending || !this.state.context?.canAdmin) return;
    const lease = this.capture(), action = ++this.permissionActionSequence;
    this.publish({ permissionPending: true, problem: "", message: "" });
    try {
      if (original.contextKey !== permissionOriginalKey(lease.context)) throw Error("This permission request belongs to a different signed-in context.");
      const context = await this.api.context(lease, original.namespace);
      if (!context.canAdmin || context.installation.id !== original.installationId) throw Error("Current administration of the original installation is required for readback.");
      const result = await this.api.grants(lease, original.namespace);
      const current = await this.api.context(lease, original.namespace);
      if (!lease.isCurrent() || action !== this.permissionActionSequence || this.state.permissionOriginal !== original) return;
      if (contextIdentity(context) !== contextIdentity(current)) { await this.refresh(); return; }
      const grant = result.grants.find(value => value.actorId === original.input.actorId);
      const input = grant && { actorId: grant.actorId, permissions: grant.permissions, airlines: grant.airlines, stations: grant.stations };
      if (!grant || grant.version !== original.expectedVersion || grant.revoked !== (original.phase === "revoke" ? 1 : 0) || JSON.stringify(input) !== JSON.stringify(original.input))
        throw Error("The current grant does not confirm the captured permission request. Keep its original evidence; it has not been resent.");
      this.retainPermission(null);
      if (this.state.permissionVersion === original.draftVersion && this.state.permissionDraft.actorId === original.input.actorId) this.publish({ permissionDirty: false });
      this.publish({ preview: null, message: "Original permission request confirmed by current installation readback. No permission request was resent." });
      await this.refresh();
    } catch (failure) {
      if (lease.isCurrent()) this.publish({ problem: failure instanceof Error ? failure.message : "The original permission request remains unresolved." });
    } finally { if (!this.closed && action === this.permissionActionSequence) this.publish({ permissionPending: false }); }
  };
  private async registerRights(lease: ContextLease, prepared: ReturnType<SchemaAdministrationController["prepare"]>) {
    for (const right of customerFieldRights) {
      const id = customerFieldPermission(right);
      if (!prepared.registry.permissions.some(permission => permission.id === id)) await this.api.registerPermission(lease, prepared.context.installation.namespace, id, `Customer fields: ${right}`);
    }
  }
  publishField = async () => {
    if (this.state.pending || this.state.publicationOriginal || this.state.publicationStorageProblem) return;
    const lease = this.capture();
    this.publish({ pending: true, problem: "", message: "" });
    try {
      const prepared = this.prepare(), namespace = prepared.context.installation.namespace;
      const captured: PublicationOriginal = { contextKey: permissionOriginalKey(lease.context), installation: { ...prepared.context.installation }, expectedActiveRevision: prepared.registry.activeRevision, bundle: prepared.bundle, phase: "permissions", fieldVersion: prepared.version, label: prepared.draft.label };
      this.retainPublication(captured);
      await this.registerRights(lease, prepared);
      this.retainPublication({ ...captured, phase: "draft" });
      await this.api.saveDraft(lease, namespace, prepared.bundle);
      const original = { ...captured, phase: "publication" as const };
      this.retainPublication(original);
      const publication = await this.api.publish(lease, namespace, prepared.registry.activeRevision, prepared.bundle);
      if (!lease.isCurrent()) return;
      if (publication.schemaRevision !== prepared.bundle.revision) throw Error("The publication reply does not identify the prepared release. Review the current registry.");
      if (this.state.publicationOriginal !== original) return;
      this.retainPublication(null);
      this.publish({ preview: null, message: `${prepared.draft.label} published. Assign field permissions to make it available to a desk.` });
      await this.refresh();
    } catch (failure) {
      if (lease.isCurrent()) this.publish({ problem: this.state.publicationOriginal ? "The captured schema preparation or publication remains unresolved. Read back its original installation before another publication." : failure instanceof Error ? failure.message : "The publication request could not be prepared." });
    } finally { if (!this.closed) this.publish({ pending: false }); }
  };
  readBackPublication = async () => {
    const original = this.state.publicationOriginal, selected = this.state.context;
    if (!original || this.state.pending || !selected?.canAdmin) return;
    const lease = this.capture();
    this.publish({ pending: true, problem: "", message: "" });
    try {
      if (original.contextKey !== permissionOriginalKey(lease.context) || selected.installation.id !== original.installation.id || selected.installation.namespace !== original.installation.namespace || selected.installation.environment !== original.installation.environment)
        throw Error("Select the original installation in its signed-in context before publication readback.");
      const context = await this.api.context(lease, original.installation.namespace);
      if (!context.canAdmin || JSON.stringify(context.installation) !== JSON.stringify(original.installation)) throw Error("Current administration of the original installation is required for readback.");
      const registry = await this.api.registry(lease, original.installation.namespace);
      const current = await this.api.context(lease, original.installation.namespace);
      if (!lease.isCurrent() || this.state.publicationOriginal !== original) return;
      if (contextIdentity(context) !== contextIdentity(current)) { await this.refresh(); return; }
      if (original.phase !== "publication" || registry.activeRevision !== original.bundle.revision || JSON.stringify(registry.installation) !== JSON.stringify(original.installation) || JSON.stringify(registry.bundle) !== JSON.stringify(original.bundle))
        throw Error("The current release does not confirm the captured publication. Retain its original evidence; no schema request was resent.");
      this.retainPublication(null);
      this.publish({ preview: null, message: "Original publication confirmed by current installation readback. No schema request was resent." });
      await this.refresh();
    } catch (failure) { if (lease.isCurrent()) this.publish({ problem: failure instanceof Error ? failure.message : "The original publication remains unresolved." }); }
    finally { if (!this.closed) this.publish({ pending: false }); }
  };
  previewField = async () => {
    if (this.state.pending || this.state.publicationOriginal || this.state.publicationStorageProblem) return;
    const lease = this.capture();
    this.publish({ pending: true, preview: null, problem: "", message: "" });
    try {
      const prepared = this.prepare(), namespace = prepared.context.installation.namespace;
      await this.registerRights(lease, prepared);
      const preview = await this.api.preview(lease, namespace, prepared.bundle);
      const current = await this.api.context(lease, namespace);
      if (!lease.isCurrent()) return;
      if (contextIdentity(current) !== contextIdentity(prepared.context)) { await this.refresh(); return; }
      if (this.state.fieldVersion !== prepared.version) return;
      if (preview.schemaRevision !== prepared.bundle.revision || preview.records.some(row => row.record.tenantId !== this.options.workspace.tenantId || row.record.namespace !== namespace)) throw Error("The draft preview belongs to a different schema context. Refresh the authorized view.");
      this.publish({ preview, message: "Draft preview loaded with your current field permissions. The active schema is unchanged." });
    } catch (failure) { if (lease.isCurrent()) this.publish({ problem: failure instanceof Error ? failure.message : "The current draft could not be previewed." }); }
    finally { if (!this.closed) this.publish({ pending: false }); }
  };
  dispose = () => { if (this.closed) return; this.closed = true; clearTimeout(this.timer); this.readSequence++; this.permissionActionSequence++; this.scope.close(); this.parent.signal.removeEventListener("abort", this.dispose); this.state = { ...this.state, context: null, registry: null, grants: [], preview: null }; this.listeners.clear(); };
}
