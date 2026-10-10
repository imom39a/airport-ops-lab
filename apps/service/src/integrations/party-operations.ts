import { createHash, randomUUID } from "node:crypto";
import type { Store } from "../store.js";
import { canonical, HttpError } from "../auth.js";
import type { IntegrationContext, SourceCredentialScope } from "./runtime.js";
import { credentialReferenceSchema, type CredentialReference } from "../credential-authority.js";
import { partyRequestSchema, partyReceiptSchema, type PartyRequest, type PartyReceipt } from "../../../../packages/contracts/src/customer-schema.js";
import { AdapterError } from "./adapters/index.js";
import type { ControlledPartyAdapter, ProviderPartyRequest, ProviderPartyResult } from "./adapters/controlled-party.js";

export const partyCapability = (action: "checkIn" | "board") => action === "checkIn" ? "acceptance.checkIn" : "boarding.board";
const digest = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
const terminal = (status: string) => status === "confirmed" || status === "rejected";
const fail = (status: number, code: string, message: string): never => { throw new HttpError(status, code, message); };
export interface PinnedPartyTarget {
  itemId: string; passengerLegId: string; externalId: string; operatingLegId: string; canonicalOperatingLegId: string; operatingSubjectId: string; airline: string; station: string; expectedRevision: number;
  connectionId: string; namespace: string; profileId: string; baseUrl: string; secretRef: string;
  configurationFingerprint: string; mappingVersion: number; policyVersion: number; schemaRevision: number; adapterId: string;
}
export interface PartyGroup {
  groupId: string; externalKey: string; requestHash: string; targets: PinnedPartyTarget[];
  admission: "not-sent" | "io-started"; attempts: number; nextAttemptAt: number; recoveryRequired: boolean;
}
interface SavedParty {
  request: PartyRequest; receipt: PartyReceipt; groups: PartyGroup[];
  /** Rows predating named credentials belong only to the Legacy realm. */
  realm?: "legacy" | "product";
  credential?: CredentialReference;
  dispatchCredential?: CredentialReference;
  dispatchAuthorization?: SourceCredentialScope["authorization"];
  explicitlyResumedUnsent?: boolean;
  authorization: SourceCredentialScope["authorization"];
}
export interface PartyHooks {
  resolve(ctx: IntegrationContext, action: "checkIn" | "board", item: PartyRequest["items"][number]): PinnedPartyTarget;
  check(ctx: IntegrationContext, party: SavedParty, group?: PartyGroup, recovery?: boolean): void;
  visible(ctx: IntegrationContext, party: SavedParty): boolean;
  adapter(group: PartyGroup, beforeCommandIo: () => void): ControlledPartyAdapter;
  emit(ctx: IntegrationContext, operationId: string, group: PartyGroup | undefined, evidence: Record<string, unknown>): void;
  sanitize(connectionId: string, value: unknown): unknown;
  restore?(saved: SourceCredentialScope): IntegrationContext;
}
/** Original party membership, submission keys and item evidence survive every retry. */
export class PartyOperations {
  private contexts = new Map<string, IntegrationContext>();
  private inFlight = new Set<string>();
  private tasks = new Set<Promise<unknown>>();
  private closed = false;
  constructor(private store: Store, private hooks: PartyHooks, private now = Date.now) {
    store.db.exec("CREATE TABLE IF NOT EXISTS party_operations(tenant_id TEXT NOT NULL,operation_id TEXT NOT NULL,workspace_id TEXT NOT NULL,actor_id TEXT NOT NULL,envelope TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(tenant_id,operation_id)); CREATE TABLE IF NOT EXISTS party_items(tenant_id TEXT NOT NULL,operation_id TEXT NOT NULL,item_id TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(tenant_id,operation_id,item_id)); CREATE TABLE IF NOT EXISTS party_groups(tenant_id TEXT NOT NULL,operation_id TEXT NOT NULL,group_id TEXT NOT NULL,connection_id TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(tenant_id,operation_id,group_id));");
    for (const row of store.all("SELECT * FROM party_operations")) {
      const saved = JSON.parse(row.value) as SavedParty;
      let changed = false;
      for (const group of saved.groups) if (this.unresolvedGroup(saved, group)) {
        group.recoveryRequired = true;
        for (const item of this.groupItems(saved, group)) if (!terminal(item.status)) { item.status = "unknown"; item.code = "PROCESS_RESTART"; changed = true; }
      }
      if (changed) this.save(row.tenant_id, row.operation_id, saved);
    }
  }
  private key(tenant: string, operation: string) { return tenant + ":" + operation; }
  private row(ctx: IntegrationContext, id: string) {
    const row = this.store.get("SELECT * FROM party_operations WHERE tenant_id=? AND operation_id=? AND workspace_id=?", ctx.tenantId, id, ctx.workspaceId);
    if (!row || (!ctx.canAdmin && row.actor_id !== ctx.actorId)) fail(404, "OPERATION_NOT_FOUND", "This original party request is not available.");
    const saved = JSON.parse(row!.value) as SavedParty;
    if ((saved.realm ?? "legacy") !== (ctx.credential?.reference.realm ?? "legacy") || !ctx.authorize() || !this.hooks.visible(ctx, saved)) fail(404, "OPERATION_NOT_FOUND", "This original party request is outside the current view.");
    return { row: row!, saved };
  }
  private aggregate(saved: SavedParty) {
    const items = saved.receipt.items;
    const resolved = items.every((item) => terminal(item.status));
    saved.receipt.resolution = resolved ? "resolved" : "unresolved";
    saved.receipt.outcome = !resolved ? "pending" : items.every((item) => item.status === "confirmed") ? "confirmed" : items.every((item) => item.status === "rejected") ? "rejected" : "mixed";
    saved.receipt.progress = resolved ? "finished" : items.every((item) => item.status === "localaccepted") ? "queued" : "active";
    saved.receipt.updatedAt = new Date(this.now()).toISOString();
  }
  private save(tenant: string, id: string, saved: SavedParty) {
    this.aggregate(saved);
    this.store.transaction(() => {
      this.store.run("UPDATE party_operations SET value=? WHERE tenant_id=? AND operation_id=?", JSON.stringify(saved), tenant, id);
      for (const item of saved.receipt.items) this.store.run("INSERT INTO party_items VALUES(?,?,?,?) ON CONFLICT(tenant_id,operation_id,item_id) DO UPDATE SET value=excluded.value", tenant, id, item.itemId, JSON.stringify(item));
      for (const group of saved.groups) this.store.run("INSERT INTO party_groups VALUES(?,?,?,?,?) ON CONFLICT(tenant_id,operation_id,group_id) DO UPDATE SET value=excluded.value", tenant, id, group.groupId, group.targets[0].connectionId, JSON.stringify(group));
    });
  }
  submit(ctx: IntegrationContext, input: unknown): PartyReceipt {
    const request = partyRequestSchema.parse(input);
    if (!ctx.authorize()) fail(403, "FORBIDDEN", "Current workspace authorization is required.");
    const existing = this.store.get("SELECT * FROM party_operations WHERE tenant_id=? AND operation_id=?", ctx.tenantId, request.operationId);
    if (existing) {
      if (existing.workspace_id !== ctx.workspaceId || existing.actor_id !== ctx.actorId || existing.envelope !== canonical(request)) fail(409, "OPERATION_ID_REUSED", "The original operation already names different immutable inputs.");
      return this.row(ctx, request.operationId).saved.receipt;
    }
    if (this.store.get("SELECT 1 FROM external_operations WHERE tenant_id=? AND operation_id=?", ctx.tenantId, request.operationId)) fail(409, "OPERATION_ID_REUSED", "This identity already names another operational command.");
    if (!ctx.canOperate || (ctx.capabilities && !ctx.capabilities.includes("*") && !ctx.capabilities.includes(partyCapability(request.action)))) fail(403, "FORBIDDEN", "The current grant does not permit this passenger action.");
    if (this.store.get("SELECT COUNT(*) AS count FROM party_operations WHERE tenant_id=? AND json_extract(value,'$.receipt.resolution')='unresolved'", ctx.tenantId)!.count >= 2000) fail(429, "OPERATION_QUEUE_LIMIT", "Recover existing requests before accepting more work.");
    const targets = request.items.map((item) => this.hooks.resolve(ctx, request.action, item));
    const grouped = new Map<string, PinnedPartyTarget[]>();
    for (const target of targets) { const key = target.connectionId + ":" + target.configurationFingerprint; grouped.set(key, [...(grouped.get(key) ?? []), target]); }
    if (grouped.size > 20) fail(422, "PARTY_GROUP_LIMIT", "The request exceeds the provider group limit.");
    const groups: PartyGroup[] = [...grouped.values()].map((targets) => {
      const groupId = randomUUID(), externalKey = digest([ctx.tenantId, request.operationId, groupId]);
      return { groupId, externalKey, targets, requestHash: digest({ action: request.action, items: targets.map(this.providerTarget) }), admission: "not-sent", attempts: 0, nextAttemptAt: 0, recoveryRequired: false };
    });
    const createdAt = new Date(this.now()).toISOString();
    const receipt: PartyReceipt = { operationId: request.operationId, action: request.action, createdAt, updatedAt: createdAt, progress: "queued", resolution: "unresolved", outcome: "pending",
      items: request.items.map((item) => ({ itemId: item.itemId, passengerLegId: item.passengerLegId, status: "localaccepted", recoveryEligible: true })),
      groups: groups.map((group) => { const target = group.targets[0]; return { groupId: group.groupId, itemIds: group.targets.map((item) => item.itemId), connectionId: target.connectionId, accountNamespace: target.namespace, externalKey: group.externalKey, interpretation: { schemaRevision: target.schemaRevision, mappingVersion: target.mappingVersion, policyVersion: target.policyVersion, configurationFingerprint: target.configurationFingerprint } }; }),
    };
    const saved: SavedParty = { request, receipt, groups, realm: ctx.credential?.reference.realm ?? "legacy", credential: ctx.credential?.reference,
      authorization: { visibilityVersion: ctx.visibilityVersion, capabilities: ctx.capabilities, airlines: ctx.airlines, stations: ctx.stations, canAdmin: ctx.canAdmin, canOperate: ctx.canOperate } };
    this.store.transaction(() => {
      ctx.admitClient?.(request.operationId, targets.map(target => ({ itemId: target.itemId, passengerLegId: target.passengerLegId,
        connectionId: target.connectionId, namespace: target.namespace, externalId: target.externalId,
        operatingLegId: target.operatingLegId, operatingSubjectId: target.operatingSubjectId, airline: target.airline, station: target.station,
        mappingVersion: target.mappingVersion, policyVersion: target.policyVersion, schemaRevision: target.schemaRevision })));
      this.store.run("INSERT INTO party_operations VALUES(?,?,?,?,?,?)", ctx.tenantId, request.operationId, ctx.workspaceId, ctx.actorId, canonical(request), JSON.stringify(saved));
      this.save(ctx.tenantId, request.operationId, saved);
      this.hooks.emit(ctx, request.operationId, undefined, { status: "localaccepted", itemCount: request.items.length });
    });
    this.contexts.set(this.key(ctx.tenantId, request.operationId), ctx);
    this.schedule(ctx, request.operationId);
    return partyReceiptSchema.parse(receipt);
  }
  private providerTarget(target: PinnedPartyTarget) { return { itemId: target.itemId, externalId: target.externalId, operatingLegId: target.operatingLegId, airline: target.airline, station: target.station, expectedRevision: target.expectedRevision }; }
  private groupItems(saved: SavedParty, group: PartyGroup) { return saved.receipt.items.filter((item) => group.targets.some((target) => target.itemId === item.itemId)); }
  private unresolvedGroup(saved: SavedParty, group: PartyGroup) { return this.groupItems(saved, group).some((item) => !terminal(item.status)); }
  private providerRequest(saved: SavedParty, group: PartyGroup): ProviderPartyRequest { return { operationId: group.externalKey, requestHash: group.requestHash, action: saved.request.action, items: group.targets.map(this.providerTarget) }; }
  private validate(saved: SavedParty, group: PartyGroup, result: ProviderPartyResult) {
    if (result.status !== "known" && result.status !== "not-found" || result.status === "not-found" && (result.items !== undefined || result.requestHash !== undefined)) fail(502, "PARTY_RESULT_INVALID", "An absence result cannot carry positive original-intent evidence.");
    if (result.operationId !== group.externalKey || (result.status !== "not-found" && result.requestHash !== group.requestHash)) fail(502, "PARTY_RESULT_CORRELATION_INVALID", "The provider result does not identify the original group intent.");
    const seen = new Set<string>();
    for (const item of result.items ?? []) {
      const target = group.targets.find((target) => target.itemId === item.itemId);
      if (!target || seen.has(item.itemId) || item.externalId !== target.externalId || item.operatingLegId !== target.operatingLegId || item.airline !== target.airline || item.station !== target.station) fail(502, "PARTY_RESULT_CORRELATION_INVALID", "The provider result does not identify the original passenger target.");
      seen.add(item.itemId);
    }
  }
  private apply(ctx: IntegrationContext, id: string, saved: SavedParty, group: PartyGroup, result: ProviderPartyResult) {
    this.validate(saved, group, result);
    // Positive original-key evidence proves possible external I/O even when a restored local snapshot still says not-sent.
    if (result.status === "known") { group.admission = "io-started"; group.recoveryRequired = false; }
    for (const item of this.groupItems(saved, group)) {
      if (terminal(item.status)) continue;
      const evidence = result.items?.find((entry) => entry.itemId === item.itemId);
      item.status = !evidence || result.status === "not-found" ? "unknown" : evidence.status === "accepted" ? "externallyaccepted" : evidence.status;
      item.code = evidence?.code ?? (item.status === "unknown" ? "PARTY_ITEM_RESULT_UNKNOWN" : undefined);
      if (evidence && evidence.status === "confirmed") item.evidence = this.hooks.sanitize(group.targets[0].connectionId, { operationId: id, itemId: item.itemId, passengerLegId: item.passengerLegId, ...(saved.request.action === "board" ? { operatingLegId: group.targets.find((target) => target.itemId === item.itemId)!.canonicalOperatingLegId } : {}), sourceRevision: evidence.revision === undefined ? undefined : String(evidence.revision), status: saved.request.action === "checkIn" ? evidence.status === "confirmed" ? "accepted" : "not-accepted" : evidence.status === "confirmed" ? "boarded" : "not-boarded" }) as typeof item.evidence;
      if (evidence?.code) item.providerReason = this.hooks.sanitize(group.targets[0].connectionId, { code: evidence.code }) as typeof item.providerReason;
      item.recoveryEligible = !terminal(item.status);
    }
    this.store.transaction(() => {
      this.save(ctx.tenantId, id, saved);
      this.hooks.emit(ctx, id, group, { status: saved.receipt.resolution, providerKey: group.externalKey });
    });
  }
  private schedule(ctx: IntegrationContext, id: string) {
    if (this.closed || this.inFlight.has(this.key(ctx.tenantId, id))) return;
    const promise = this.dispatch(ctx, id);
    this.tasks.add(promise); void promise.finally(() => this.tasks.delete(promise)).catch(() => {});
  }
  poll() {
    if (this.closed) return;
    for (const [key, ctx] of this.contexts) { const id = key.slice(ctx.tenantId.length + 1); const row = this.store.get("SELECT value FROM party_operations WHERE tenant_id=? AND operation_id=?", ctx.tenantId, id); if (!row || JSON.parse(row.value).receipt.resolution === "resolved") { this.contexts.delete(key); continue; } this.schedule(ctx, id); }
  }
  private async dispatch(ctx: IntegrationContext, id: string) {
    const key = this.key(ctx.tenantId, id); this.inFlight.add(key);
    try {
      const { saved } = this.row(ctx, id);
      for (const group of saved.groups) {
        if (group.admission !== "not-sent" || group.recoveryRequired || group.nextAttemptAt > this.now() || !this.unresolvedGroup(saved, group)) continue;
        try {
          await ctx.revalidate?.();
          this.hooks.check(ctx, saved, group);
          const adapter = this.hooks.adapter(group, () => {
            this.hooks.check(ctx, saved, group);
            group.admission = "io-started"; group.attempts++;
            for (const item of this.groupItems(saved, group)) if (!terminal(item.status)) item.status = "dispatched";
            this.store.transaction(() => {
              this.save(ctx.tenantId, id, saved);
              this.hooks.emit(ctx, id, group, { status: "dispatched", attempt: group.attempts });
            });
          });
          const previous = await adapter.lookup(group.externalKey);
          await ctx.revalidate?.(); this.hooks.check(ctx, saved, group); this.validate(saved, group, previous);
          if (previous.status !== "not-found") { this.apply(ctx, id, saved, group, previous); continue; }
          const result = await adapter.submit(this.providerRequest(saved, group));
          await ctx.revalidate?.(); this.hooks.check(ctx, saved, undefined, true); this.apply(ctx, id, saved, group, result);
        } catch (error) {
          if (this.closed) return;
          const code = error instanceof HttpError || error instanceof AdapterError ? error.code : "SOURCE_UNAVAILABLE";
          const deferred = group.admission === "not-sent" && ["SOURCE_BUSY", "SOURCE_USAGE_LIMIT", "SOURCE_TENANT_BUSY", "SOURCE_TENANT_USAGE_LIMIT", "SOURCE_DISPATCH_PAUSED", "SOURCE_NOT_READY", "SOURCE_STALE"].includes(code);
          group.nextAttemptAt = deferred ? this.now() + (code.includes("USAGE_LIMIT") ? 60000 : ["SOURCE_NOT_READY", "SOURCE_STALE", "SOURCE_DISPATCH_PAUSED"].includes(code) ? 0 : 250) : 0;
          for (const item of this.groupItems(saved, group)) if (!terminal(item.status)) { item.status = deferred ? "localaccepted" : group.admission === "not-sent" ? "rejected" : "unknown"; item.code = code; item.recoveryEligible = !terminal(item.status); }
          this.store.transaction(() => { this.save(ctx.tenantId, id, saved); this.hooks.emit(ctx, id, group, { code, dispatchAdmission: group.admission }); });
        }
      }
    } catch { /* Revoked visibility prevents delivery; accepted originals remain durable. */ }
    finally { this.inFlight.delete(key); }
  }
  async get(ctx: IntegrationContext, id: string): Promise<PartyReceipt> {
    const { row, saved } = this.row(ctx, id);
    if (this.inFlight.has(this.key(ctx.tenantId, id))) return saved.receipt;
    const key = this.key(ctx.tenantId, id); this.inFlight.add(key);
    try {
      for (const group of saved.groups) if (this.unresolvedGroup(saved, group) && (group.admission === "io-started" || group.recoveryRequired)) {
        this.hooks.check(ctx, saved, undefined, true);
        try {
          const result = await this.hooks.adapter(group, () => fail(409, "RECOVERY_READ_ONLY", "Lookup cannot submit replacement work.")).lookup(group.externalKey);
          await ctx.revalidate?.(); this.hooks.check(ctx, saved, undefined, true); this.validate(saved, group, result);
          if (result.status === "not-found" && group.admission === "not-sent" && group.recoveryRequired) {
            if (!saved.credential && !saved.dispatchCredential) {
              // A recovery reader cannot supply the missing historical admission.
              for (const item of this.groupItems(saved, group)) if (!terminal(item.status)) {
                item.status = "unknown"; item.code = "ORIGINAL_CREDENTIAL_REQUIRED";
              }
              this.save(ctx.tenantId, id, saved);
              continue;
            }
            // Definitive original absence plus durable not-sent admission removes only the uncertainty fence.
            // Current dispatch guards run when this same intent resumes; they may reject or defer it.
            group.recoveryRequired = false; group.nextAttemptAt = 0;
            for (const item of this.groupItems(saved, group)) if (!terminal(item.status)) { item.status = "localaccepted"; item.code = "RECOVERED_NOT_SENT"; }
            try {
              const original = this.originalContext(ctx, saved, row.actor_id);
              await original.revalidate?.(); this.hooks.check(original, saved, undefined, true);
              this.contexts.set(key, original);
            } catch (error) {
              // Proven absence permits rejection; it never permits another device to adopt this worker.
              for (const item of this.groupItems(saved, group)) if (!terminal(item.status)) {
                item.status = "rejected"; item.code = error instanceof HttpError ? error.code : "ORIGINAL_AUTHORITY_UNAVAILABLE"; item.recoveryEligible = false;
              }
            }
            this.save(ctx.tenantId, id, saved);
          } else this.apply(ctx, id, saved, group, result);
        } catch (error) {
          if (error instanceof HttpError && [401, 403, 404].includes(error.status)) throw error;
          // A bad or unavailable lookup cannot clear the original uncertainty fence.
        }
      }
      return partyReceiptSchema.parse(saved.receipt);
    } finally { this.inFlight.delete(key); }
  }
  async original(ctx: IntegrationContext, id: string) {
    const realm = ctx.credential?.reference.realm === "product" ? "named" as const : "demo" as const;
    if (!this.store.get("SELECT 1 FROM party_operations WHERE tenant_id=? AND operation_id=?", ctx.tenantId, id)) {
      if (!ctx.authorize()) fail(403, "FORBIDDEN", "Current workspace access is required.");
      return { state: "absent" as const, realm, actorId: ctx.actorId, tenantId: ctx.tenantId, workspaceId: ctx.workspaceId, operationId: id };
    }
    const receipt = await this.get(ctx, id), { row, saved } = this.row(ctx, id);
    return { state: "retained" as const, realm, actorId: row.actor_id as string, tenantId: ctx.tenantId, workspaceId: ctx.workspaceId, request: saved.request, receipt };
  }
  list(ctx: IntegrationContext, query: { after?: string; limit?: number } = {}) {
    if (!ctx.authorize()) fail(403, "FORBIDDEN", "Current workspace authorization is required.");
    const scope = digest([ctx.tenantId, ctx.workspaceId, ctx.actorId, ctx.visibilityVersion, ctx.capabilities, ctx.airlines, ctx.stations]);
    const match = query.after?.match(/^([a-f0-9]{64}):(\d+)$/);
    if (query.after && (!match || match[1] !== scope)) fail(409, "PARTY_CURSOR_SCOPE_CHANGED", "Restart discovery under current grants.");
    const after = match ? Number(match[2]) : 0, limit = query.limit ?? 100;
    if (!Number.isSafeInteger(after) || !Number.isInteger(limit) || limit < 1 || limit > 100) fail(400, "INVALID_PARTY_CURSOR", "Use a bounded valid party cursor.");
    const rows = this.store.all("SELECT rowid,* FROM party_operations WHERE tenant_id=? AND workspace_id=? AND rowid>? AND (? OR actor_id=?) ORDER BY rowid", ctx.tenantId, ctx.workspaceId, after, Number(ctx.canAdmin), ctx.actorId).filter((row) => { const saved = JSON.parse(row.value) as SavedParty; return (saved.realm ?? "legacy") === (ctx.credential?.reference.realm ?? "legacy") && this.hooks.visible(ctx, saved); }).slice(0, limit + 1);
    return { operations: rows.slice(0, limit).map((row) => JSON.parse(row.value).receipt as PartyReceipt), nextCursor: rows.length > limit ? scope + ":" + rows[limit - 1].rowid : null };
  }
  pendingCount(ctx: IntegrationContext) {
    return this.store.all("SELECT value FROM party_operations WHERE tenant_id=? AND workspace_id=? AND (? OR actor_id=?) AND json_extract(value,'$.receipt.resolution')='unresolved'", ctx.tenantId, ctx.workspaceId, Number(ctx.canAdmin), ctx.actorId).filter((row) => { const saved = JSON.parse(row.value) as SavedParty; return (saved.realm ?? "legacy") === (ctx.credential?.reference.realm ?? "legacy") && this.hooks.visible(ctx, saved); }).length;
  }
  private originalContext(reader: IntegrationContext, saved: SavedParty, actorId: string): IntegrationContext {
    const reference = credentialReferenceSchema.safeParse(saved.explicitlyResumedUnsent ? saved.dispatchCredential : saved.credential);
    if (!reference.success) {
      return fail(409, "ORIGINAL_AUTHORITY_UNAVAILABLE", "This original has no valid retained credential authority.");
    }
    if (reference.data.actorId !== actorId || reference.data.realm !== (saved.realm ?? "legacy")) fail(409, "ORIGINAL_AUTHORITY_UNAVAILABLE", "The retained original credential does not match its owner.");
    const authorization = saved.explicitlyResumedUnsent ? saved.dispatchAuthorization : saved.authorization;
    if (!authorization) return fail(409, "ORIGINAL_AUTHORITY_UNAVAILABLE", "The explicitly resumed dispatch scope is unavailable.");
    const restored = this.hooks.restore?.({ credential: reference.data, workspaceId: reader.workspaceId, tenantId: reader.tenantId, actorId, authorization });
    if (!restored) fail(409, "ORIGINAL_AUTHORITY_UNAVAILABLE", "The original credential cannot be restored.");
    return restored!;
  }
  /** Deliberately attach current same-actor authority only to proven historical unsent work. */
  async resume(ctx: IntegrationContext, id: string): Promise<PartyReceipt> {
    const { row, saved } = this.row(ctx, id), credential = ctx.credential;
    if (row.actor_id !== ctx.actorId || !ctx.canOperate || !credential || credential.reference.realm !== "legacy" || credential.reference.actorId !== row.actor_id || saved.credential !== undefined || (saved.realm ?? "legacy") !== "legacy")
      fail(403, "ORIGINAL_CREDENTIAL_REQUIRED", "Only the original actor can explicitly resume this historical unsent request.");
    const key = this.key(ctx.tenantId, id);
    if (this.inFlight.has(key)) fail(409, "ORIGINAL_RESUME_CHANGED", "Original recovery is still running. Inspect it before resuming.");
    const groups = saved.groups.filter(group => this.unresolvedGroup(saved, group));
    if (!groups.length || groups.some(group => group.admission !== "not-sent" || group.attempts !== 0 || !group.recoveryRequired))
      fail(409, "ORIGINAL_RESUME_UNSAFE", "Only proven unsent groups with zero attempts can resume.");
    const captured = canonical(saved);
    const validate = () => {
      credential!.current();
      this.hooks.check(ctx, saved, undefined, true);
      for (const group of groups) this.hooks.check(ctx, saved, group, true);
      if (canonical(this.row(ctx, id).saved) !== captured) fail(409, "ORIGINAL_RESUME_CHANGED", "The original recovery state changed. Inspect its current evidence.");
    };
    this.inFlight.add(key);
    try {
      await ctx.revalidate?.(); validate();
      for (const group of groups) {
        const result = await this.hooks.adapter(group, () => fail(409, "RECOVERY_READ_ONLY", "Resumption lookup cannot submit work.")).lookup(group.externalKey);
        await ctx.revalidate?.(); validate(); this.validate(saved, group, result);
        if (result.status !== "not-found") {
          this.apply(ctx, id, saved, group, result);
          fail(409, "ORIGINAL_RESUME_UNSAFE", "Recover the existing provider evidence without repeating its submission.");
        }
      }
      this.store.transaction(() => {
        validate();
        saved.dispatchCredential = { ...credential!.reference };
        saved.dispatchAuthorization = { visibilityVersion: ctx.visibilityVersion, capabilities: ctx.capabilities, airlines: ctx.airlines, stations: ctx.stations, canAdmin: ctx.canAdmin, canOperate: ctx.canOperate };
        saved.explicitlyResumedUnsent = true;
        for (const group of groups) {
          group.recoveryRequired = false; group.nextAttemptAt = 0;
          for (const item of this.groupItems(saved, group)) if (!terminal(item.status)) {
            item.status = "localaccepted"; item.code = "EXPLICIT_UNSENT_RESUMED";
          }
        }
        this.save(ctx.tenantId, id, saved);
        this.hooks.emit(ctx, id, undefined, { explicitResume: true, realm: credential!.reference.realm, dispatchCredentialDigest: digest(credential!.reference), groupIds: groups.map(group => group.groupId) });
      });
      this.contexts.set(key, ctx);
      return partyReceiptSchema.parse(saved.receipt);
    } finally { this.inFlight.delete(key); }
  }
  /** Configuration can release a pause only for already recovered exact Native workers. */
  configurationResumeReady(connectionId: string): boolean {
    const rows = this.store.all("SELECT DISTINCT party_operations.* FROM party_groups JOIN party_operations ON party_groups.tenant_id=party_operations.tenant_id AND party_groups.operation_id=party_operations.operation_id WHERE party_groups.connection_id=?", connectionId);
    return rows.every(row => {
      const saved = JSON.parse(row.value) as SavedParty, groups = saved.groups.filter(group => group.targets[0].connectionId === connectionId && this.unresolvedGroup(saved, group));
      if (!groups.length) return true;
      const ctx = this.contexts.get(this.key(row.tenant_id, row.operation_id));
      if (!ctx || saved.realm !== "product" || canonical(ctx.credential?.reference) !== canonical(saved.credential)) return false;
      try {
        for (const group of groups) {
          if (group.admission !== "not-sent" || group.recoveryRequired) return false;
          this.hooks.check(ctx, saved, group, true);
        }
        return true;
      } catch { return false; }
    });
  }
  unresolved(connectionId: string, capability?: string, airlines?: string[], stations?: string[]) {
    return this.store.all("SELECT party_operations.value FROM party_groups JOIN party_operations ON party_groups.tenant_id=party_operations.tenant_id AND party_groups.operation_id=party_operations.operation_id WHERE party_groups.connection_id=?", connectionId).some((row) => { const saved = JSON.parse(row.value) as SavedParty; return (!capability || partyCapability(saved.request.action) === capability) && saved.groups.some((group) => group.targets.some((target) => target.connectionId === connectionId && (!airlines || airlines.includes(target.airline)) && (!stations || stations.includes(target.station))) && this.unresolvedGroup(saved, group)); });
  }
  uncertain(connectionId: string) {
    return this.store.all("SELECT party_operations.value FROM party_groups JOIN party_operations ON party_groups.tenant_id=party_operations.tenant_id AND party_groups.operation_id=party_operations.operation_id WHERE party_groups.connection_id=?", connectionId).some((row) => {
      const saved = JSON.parse(row.value) as SavedParty;
      return saved.groups.some((group) => group.targets[0].connectionId === connectionId && this.unresolvedGroup(saved, group) && (group.recoveryRequired || group.admission === "io-started"));
    });
  }
  async close() { this.closed = true; await Promise.allSettled([...this.tasks]); }
}
