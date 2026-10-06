import { randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import fixture from "../../../docs/specifications/fixtures/domestic-departure-v1.json";
import { fixedPositionInputSchema, profileInputSchema, profileUpdateInputSchema, namingRetireInputSchema, associationInputSchema, type ClientProfile, type ClientAssociation, type ClientAttribution, type NamingRegistry, type NamingMutationReceipt, type ServicePosition } from "../../../packages/contracts/src/client-naming.ts";
import { Store } from "./store.ts";
import { canonical, digest, opaque, HttpError } from "./auth.ts";
import { DEMO_WORKSPACE, type WorkspaceAccess } from "./tenancy.ts";

export interface NamingAccess extends WorkspaceAccess { canNamingAdmin: boolean }
export interface NamingContext { access: NamingAccess; authorize: () => NamingAccess }
const fail = (status: number, code: string, message: string): never => { throw new HttpError(status, code, message); };
const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const candidate = () => "NOMAD" + [...randomBytes(9)].map((byte) => alphabet[byte & 31]).join("");
export const namingCookieName = (workspaceId: string) => `ops_client_association_${digest(workspaceId).slice(0, 16)}`;
export function namingAssociationCookie(req: Pick<IncomingMessage, "headers">, workspaceId: string) {
  return req.headers.cookie?.split(";").map((value) => value.trim()).find((value) => value.startsWith(namingCookieName(workspaceId) + "="))?.split("=")[1] || undefined;
}
interface StoredAssociation { associationId: string; workspaceId: string; profileId: string; station: string; revision: number; captureReference: string; profileEpoch: number }
export class ClientNamingRuntime {
  constructor(private readonly store: Store, private readonly codeCandidate: () => string = candidate) {
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS naming_terminals(tenant_id TEXT NOT NULL,station TEXT NOT NULL,id TEXT NOT NULL,alias TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(tenant_id,station,id),UNIQUE(tenant_id,station,alias));
      CREATE TABLE IF NOT EXISTS naming_locations(tenant_id TEXT NOT NULL,station TEXT NOT NULL,terminal_id TEXT NOT NULL,id TEXT NOT NULL,alias TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(tenant_id,station,terminal_id,id),UNIQUE(tenant_id,station,terminal_id,alias));
      CREATE TABLE IF NOT EXISTS naming_positions(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,code TEXT NOT NULL,value TEXT NOT NULL,UNIQUE(tenant_id,code));
      CREATE TABLE IF NOT EXISTS naming_mutations(tenant_id TEXT NOT NULL,actor_id TEXT NOT NULL,operation_id TEXT NOT NULL,workspace_id TEXT NOT NULL,action TEXT NOT NULL,envelope TEXT NOT NULL,receipt TEXT NOT NULL,PRIMARY KEY(tenant_id,actor_id,operation_id));
      CREATE TABLE IF NOT EXISTS naming_profiles(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,owner_actor TEXT NOT NULL,demo INTEGER NOT NULL,epoch INTEGER NOT NULL,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS naming_codes(tenant_id TEXT NOT NULL,code TEXT NOT NULL,profile_id TEXT NOT NULL,PRIMARY KEY(tenant_id,code));
      CREATE TABLE IF NOT EXISTS naming_associations(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,workspace_id TEXT NOT NULL,owner_actor TEXT NOT NULL,value TEXT NOT NULL);
    `);
  }
  private admin(ctx: NamingContext) {
    const access = ctx.authorize();
    if (!access.canNamingAdmin || access.id === DEMO_WORKSPACE) fail(403, "NAMING_ADMIN_REQUIRED", "A current tenant administrator configures fixed positions.");
    return access;
  }
  private station(access: NamingAccess, station: string) {
    if (!fixture.stations.some((airport) => airport.code === station)) fail(422, "AIRPORT_NOT_CONFIGURED", "Select a configured airport station.");
    if (!access.stations.includes("*") && !access.stations.includes(station)) fail(403, "NAMING_STATION_FORBIDDEN", "This station is outside your current workspace scope.");
  }
  private operate(ctx: NamingContext) {
    const a = ctx.authorize();
    if (!a.canOperate) fail(403, "NAMING_OPERATE_REQUIRED", "A current airport agent role is required to register or associate a client.");
    return a;
  }
  private profileRow(a: NamingAccess, id: string) {
    const row = this.store.get("SELECT * FROM naming_profiles WHERE id=? AND tenant_id=?", id, a.tenantId);
    if (!row || (row.demo && (a.id !== DEMO_WORKSPACE || row.owner_actor !== a.actorId)) || (!row.demo && a.id === DEMO_WORKSPACE)) fail(403, "NAMING_PROFILE_FORBIDDEN", "This client profile is unavailable in your current scope.");
    return row!;
  }
  private position(a: NamingAccess, id: string, requireActive = true): ServicePosition {
    const row = this.store.get("SELECT value FROM naming_positions WHERE id=? AND tenant_id=?", id, a.tenantId);
    if (!row || a.id === DEMO_WORKSPACE) fail(403, "NAMING_POSITION_FORBIDDEN", "This fixed position is unavailable in your current scope.");
    const value = JSON.parse(row!.value) as ServicePosition;
    this.station(a, value.station);
    if (requireActive && value.lifecycle !== "active") fail(409, "POSITION_RETIRED", "This fixed position is retired.");
    return value;
  }
  private profile(a: NamingAccess, id: string, active = true): ClientProfile {
    const value = JSON.parse(this.profileRow(a, id).value) as ClientProfile;
    if (active && value.lifecycle !== "active") fail(409, "PROFILE_RETIRED", "This profile is retired. Recover previously admitted work under its original scope.");
    if (value.kind === "fixed") this.position(a, value.servicePositionId!, active);
    else if (!a.canNamingAdmin && !a.stations.includes("*") && !value.stations.includes("*") && !value.stations.some((station) => a.stations.includes(station))) fail(403, "NAMING_PROFILE_FORBIDDEN", "This profile is outside your current station scope.");
    return value;
  }
  private editor(ctx: NamingContext, profileId: string) {
    const a = ctx.authorize(), row = this.profileRow(a, profileId), profile = this.profile(a, profileId, false);
    if (!a.canNamingAdmin && !(a.canOperate && profile.kind === "portable" && row.owner_actor === a.actorId)) fail(403, "NAMING_ADMIN_REQUIRED", "Only a tenant administrator or the authorized portable profile creator can change this profile.");
    return { a, row, profile };
  }
  receipt(ctx: NamingContext, operationId: string): NamingMutationReceipt {
    const a = ctx.authorize();
    const row = this.store.get("SELECT * FROM naming_mutations WHERE tenant_id=? AND actor_id=? AND operation_id=? AND workspace_id=?", a.tenantId, a.actorId, operationId, a.id);
    if (!row) fail(404, "NAMING_OPERATION_NOT_FOUND", "The original naming operation was not found in your current scope.");
    if (row!.action.startsWith("position.") || row!.action === "profile.create.fixed") this.admin(ctx);
    else if (!a.canNamingAdmin) this.operate(ctx);
    return JSON.parse(row!.receipt);
  }
  originalAssociation(ctx: NamingContext, operationId: string) {
    const a = this.operate(ctx);
    return !!this.store.get("SELECT 1 FROM naming_mutations WHERE tenant_id=? AND actor_id=? AND operation_id=? AND workspace_id=? AND action='association.save'", a.tenantId, a.actorId, operationId, a.id);
  }
  private mutate<T extends { operationId: string }>(ctx: NamingContext, action: string, input: T, save: () => NamingMutationReceipt["value"]): NamingMutationReceipt {
    const a = ctx.authorize();
    const envelope = canonical(input);
    return this.store.transaction(() => {
      ctx.authorize();
      const prior = this.store.get("SELECT * FROM naming_mutations WHERE tenant_id=? AND actor_id=? AND operation_id=?", a.tenantId, a.actorId, input.operationId);
      if (prior) {
        if (prior.workspace_id !== a.id || prior.action !== action || prior.envelope !== envelope) fail(409, "NAMING_OPERATION_REUSED", "Recover the original naming request without changing its input.");
        return JSON.parse(prior.receipt) as NamingMutationReceipt;
      }
      const receipt: NamingMutationReceipt = { operationId: input.operationId, action, value: save() };
      this.store.run("INSERT INTO naming_mutations VALUES(?,?,?,?,?,?,?)", a.tenantId, a.actorId, input.operationId, a.id, action, envelope, JSON.stringify(receipt));
      return receipt;
    });
  }
  registry(ctx: NamingContext): NamingRegistry {
    const a = ctx.authorize();
    const inScope = (value: { station: string }) => a.stations.includes("*") || a.stations.includes(value.station);
    const values = <T>(table: string): T[] => this.store.all(`SELECT value FROM ${table} WHERE tenant_id=?`, a.tenantId).map((r) => JSON.parse(r.value));
    const profiles = this.store.all("SELECT * FROM naming_profiles WHERE tenant_id=?", a.tenantId).filter((r) => a.id === DEMO_WORKSPACE ? r.demo && r.owner_actor === a.actorId : !r.demo).map((r) => JSON.parse(r.value) as ClientProfile).filter((profile) => {
      if (profile.kind === "fixed") return values<ServicePosition>("naming_positions").some((position) => position.id === profile.servicePositionId && inScope(position));
      return a.canNamingAdmin || a.stations.includes("*") || profile.stations.includes("*") || profile.stations.some((station) => a.stations.includes(station));
    });
    return { contractVersion: 1, airports: fixture.stations.filter((s) => inScope({ station: s.code })),
      terminals: a.id === DEMO_WORKSPACE ? [] : values<NamingRegistry["terminals"][number]>("naming_terminals").filter(inScope),
      locations: a.id === DEMO_WORKSPACE ? [] : values<NamingRegistry["locations"][number]>("naming_locations").filter(inScope),
      positions: a.id === DEMO_WORKSPACE ? [] : values<ServicePosition>("naming_positions").filter(inScope), profiles,
      canAdmin: a.canNamingAdmin && a.id !== DEMO_WORKSPACE, canRegister: a.canOperate };
  }
  createPosition(ctx: NamingContext, raw: unknown) {
    const a = this.admin(ctx), input = fixedPositionInputSchema.parse(raw); this.station(a, input.station);
    return this.mutate(ctx, "position.create", input, () => {
      const terminal = { id: input.terminalId, station: input.station, label: input.terminalLabel, alias: input.terminalAlias };
      const oldTerminal = this.store.get("SELECT value FROM naming_terminals WHERE tenant_id=? AND station=? AND id=?", a.tenantId, input.station, input.terminalId);
      if (oldTerminal && oldTerminal.value !== JSON.stringify(terminal)) fail(409, "TERMINAL_MAPPING_CONFLICT", "Reuse the original terminal mapping or select another canonical terminal.");
      if (!oldTerminal) {
        if (this.store.get("SELECT 1 FROM naming_terminals WHERE tenant_id=? AND station=? AND alias=?", a.tenantId, input.station, input.terminalAlias)) fail(409, "TERMINAL_ALIAS_CONFLICT", "This terminal alias is reserved by another terminal.");
        this.store.run("INSERT INTO naming_terminals VALUES(?,?,?,?,?)", a.tenantId, input.station, input.terminalId, input.terminalAlias, JSON.stringify(terminal));
      }
      const location = { id: input.locationId, station: input.station, terminalId: input.terminalId, label: input.locationLabel, kind: input.locationKind, alias: input.locationAlias };
      const oldLocation = this.store.get("SELECT value FROM naming_locations WHERE tenant_id=? AND station=? AND terminal_id=? AND id=?", a.tenantId, input.station, input.terminalId, input.locationId);
      if (oldLocation && oldLocation.value !== JSON.stringify(location)) fail(409, "LOCATION_MAPPING_CONFLICT", "Reuse the original location mapping or select another canonical location.");
      if (!oldLocation) {
        if (this.store.get("SELECT 1 FROM naming_locations WHERE tenant_id=? AND station=? AND terminal_id=? AND alias=?", a.tenantId, input.station, input.terminalId, input.locationAlias)) fail(409, "LOCATION_ALIAS_CONFLICT", "This location alias is reserved. Choose another explicit alias.");
        this.store.run("INSERT INTO naming_locations VALUES(?,?,?,?,?,?)", a.tenantId, input.station, input.terminalId, input.locationId, input.locationAlias, JSON.stringify(location));
      }
      const code = `${input.station}${input.terminalAlias}${input.locationAlias}P${String(input.position).padStart(2, "0")}`;
      const old = this.store.get("SELECT value FROM naming_positions WHERE tenant_id=? AND code=?", a.tenantId, code);
      if (old) { const value = JSON.parse(old.value) as ServicePosition; if (value.lifecycle === "retired") fail(409, "POSITION_RETIRED", "This retired position remains reserved."); return value; }
      const { operationId: _, ...fields } = input;
      const value: ServicePosition = { ...fields, id: randomUUID(), tenantId: a.tenantId, code, lifecycle: "active", revision: 1 };
      this.store.run("INSERT INTO naming_positions VALUES(?,?,?,?)", value.id, a.tenantId, code, JSON.stringify(value)); return value;
    });
  }
  retirePosition(ctx: NamingContext, id: string, raw: unknown) {
    const a = this.admin(ctx), input = namingRetireInputSchema.parse(raw);
    return this.mutate(ctx, "position.retire", { ...input, id }, () => {
      const value = this.position(a, id, false);
      if (value.revision !== input.expectedRevision) fail(409, "NAMING_REVISION_CONFLICT", "This position changed. Refresh before saving.");
      if (value.lifecycle === "retired") fail(409, "POSITION_RETIRED", "This position is already retired.");
      const next = { ...value, lifecycle: "retired" as const, revision: value.revision + 1 };
      this.store.run("UPDATE naming_positions SET value=? WHERE id=?", JSON.stringify(next), id); return next;
    });
  }
  createProfile(ctx: NamingContext, raw: unknown) {
    const input = profileInputSchema.parse(raw), a = input.kind === "fixed" ? this.admin(ctx) : this.operate(ctx);
    if (input.kind === "fixed" && (!input.servicePositionId || input.stations)) fail(422, "FIXED_POSITION_REQUIRED", "Select one registered fixed position.");
    if (input.kind === "portable" && input.servicePositionId) fail(422, "PORTABLE_POSITION_FORBIDDEN", "Portable profiles do not own fixed positions.");
    const stations = input.stations ?? a.stations;
    if (!a.stations.includes("*") && !stations.every((station) => a.stations.includes(station))) fail(403, "NAMING_SCOPE_EXCEEDED", "Keep profile stations within your current authorized scope.");
    for (const station of stations) if (station !== "*") this.station(a, station);
    return this.mutate(ctx, `profile.create.${input.kind}`, input, () => {
      const id = randomUUID(); let code: string, servicePositionId: string | undefined;
      if (input.kind === "fixed") { const position = this.position(a, input.servicePositionId!); code = position.code; servicePositionId = position.id; }
      else {
        let reserved: string | undefined;
        for (let attempt = 0; attempt < 32; attempt++) {
          const proposed = this.codeCandidate();
          if (!/^NOMAD[0-9A-HJKMNP-TV-Z]{9}$/.test(proposed)) fail(503, "NAMING_ALLOCATION_UNAVAILABLE", "Client naming allocation is temporarily unavailable.");
          const result = this.store.run("INSERT OR IGNORE INTO naming_codes VALUES(?,?,?)", a.tenantId, proposed, id);
          if (result.changes === 1) { reserved = proposed; break; }
        }
        if (!reserved) fail(503, "NAMING_ALLOCATION_UNAVAILABLE", "Client naming allocation is temporarily unavailable. Retry the original request.");
        code = reserved!;
      }
      const value: ClientProfile = { id, tenantId: a.tenantId, kind: input.kind, code, ...(input.friendlyLabel ? { friendlyLabel: input.friendlyLabel } : {}), ...(servicePositionId ? { servicePositionId } : {}), stations: input.kind === "fixed" ? [this.position(a, servicePositionId!).station] : [...new Set(stations)], lifecycle: "active", revision: 1 };
      this.store.run("INSERT INTO naming_profiles VALUES(?,?,?,?,?,?)", id, a.tenantId, a.actorId, a.id === DEMO_WORKSPACE ? 1 : 0, 1, JSON.stringify(value)); return value;
    });
  }
  updateProfile(ctx: NamingContext, id: string, raw: unknown) {
    const { a } = this.editor(ctx, id), input = profileUpdateInputSchema.parse(raw);
    return this.mutate(ctx, "profile.update", { ...input, id }, () => {
      const row = this.profileRow(a, id), value = this.profile(a, id);
      if (value.revision !== input.expectedRevision) fail(409, "NAMING_REVISION_CONFLICT", "This profile changed. Refresh before saving.");
      let position: ServicePosition | undefined;
      if (input.servicePositionId) {
        if (!a.canNamingAdmin || value.kind !== "fixed") fail(403, "NAMING_REASSIGNMENT_FORBIDDEN", "Only a tenant administrator can reassign a fixed profile.");
        position = this.position(a, input.servicePositionId);
      }
      const next = { ...value, revision: value.revision + 1, ...(position ? { servicePositionId: position.id, code: position.code, stations: [position.station] } : {}) };
      if (input.friendlyLabel === null) delete next.friendlyLabel;
      else if (input.friendlyLabel !== undefined) next.friendlyLabel = input.friendlyLabel;
      const epoch = row.epoch + (position && position.id !== value.servicePositionId ? 1 : 0);
      this.store.run("UPDATE naming_profiles SET value=?,epoch=? WHERE id=?", JSON.stringify(next), epoch, id); return next;
    });
  }
  retireProfile(ctx: NamingContext, id: string, raw: unknown) {
    const { a } = this.editor(ctx, id), input = namingRetireInputSchema.parse(raw);
    return this.mutate(ctx, "profile.retire", { ...input, id }, () => {
      const row = this.profileRow(a, id), value = this.profile(a, id, false);
      if (value.revision !== input.expectedRevision) fail(409, "NAMING_REVISION_CONFLICT", "This profile changed. Refresh before saving.");
      if (value.lifecycle === "retired") fail(409, "PROFILE_RETIRED", "This profile is already retired.");
      const next = { ...value, lifecycle: "retired" as const, revision: value.revision + 1 };
      this.store.run("UPDATE naming_profiles SET value=?,epoch=? WHERE id=?", JSON.stringify(next), row.epoch + 1, id); return next;
    });
  }
  private association(a: NamingAccess, id: string): StoredAssociation {
    const row = this.store.get("SELECT * FROM naming_associations WHERE id=? AND tenant_id=? AND workspace_id=?", id, a.tenantId, a.id);
    if (!row || (a.id === DEMO_WORKSPACE && row.owner_actor !== a.actorId)) fail(403, "NAMING_ASSOCIATION_FORBIDDEN", "This client association is unavailable in your current workspace.");
    return JSON.parse(row!.value);
  }
  associate(ctx: NamingContext, raw: unknown) {
    const a = this.operate(ctx), input = associationInputSchema.parse(raw); this.station(a, input.station);
    if ((input.associationId === undefined) !== (input.expectedRevision === undefined)) fail(422, "ASSOCIATION_REVISION_REQUIRED", "Replacement needs the original association and its current revision.");
    return this.mutate(ctx, "association.save", input, () => {
      const profile = this.profile(a, input.profileId), row = this.profileRow(a, input.profileId);
      if (!profile.stations.includes("*") && !profile.stations.includes(input.station)) fail(403, "NAMING_STATION_FORBIDDEN", "This profile is not permitted at the selected station.");
      const previous = input.associationId ? this.association(a, input.associationId) : undefined;
      if (previous && previous.revision !== input.expectedRevision) fail(409, "NAMING_REVISION_CONFLICT", "This browser association changed. Refresh before saving.");
      const value: StoredAssociation = { associationId: previous?.associationId ?? opaque(), workspaceId: a.id, profileId: profile.id, station: input.station, revision: (previous?.revision ?? 0) + 1, captureReference: opaque(), profileEpoch: row.epoch };
      this.store.run("INSERT INTO naming_associations VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value", value.associationId, a.tenantId, a.id, a.actorId, JSON.stringify(value));
      return this.context(ctx, value.associationId);
    });
  }
  context(ctx: NamingContext, id: string): ClientAssociation {
    const a = this.operate(ctx), association = this.association(a, id), profile = this.profile(a, association.profileId), row = this.profileRow(a, association.profileId);
    this.station(a, association.station);
    if (!profile.stations.includes("*") && !profile.stations.includes(association.station)) fail(409, "NAMING_ASSIGNMENT_CHANGED", "The fixed profile moved. Associate this browser with its current position.");
    if (association.profileEpoch !== row.epoch) {
      const next = { ...association, revision: association.revision + 1, captureReference: opaque(), profileEpoch: row.epoch };
      this.store.run("UPDATE naming_associations SET value=? WHERE id=?", JSON.stringify(next), id);
      return this.context(ctx, id);
    }
    return { associationId: association.associationId, workspaceId: a.id, revision: association.revision, profile, position: profile.servicePositionId ? this.position(a, profile.servicePositionId) : null, station: association.station, captureReference: association.captureReference };
  }
  admit(ctx: NamingContext, associationId: string, captureReference: string): ClientAttribution {
    const value = this.context(ctx, associationId);
    if (!captureReference || captureReference !== value.captureReference) fail(409, "NAMING_CONTEXT_CHANGED", "Client naming context changed. Refresh before submitting new work.");
    return { tenantId: value.profile.tenantId, profileId: value.profile.id, kind: value.profile.kind, code: value.profile.code,
      ...(value.profile.friendlyLabel ? { friendlyLabel: value.profile.friendlyLabel } : {}), ...(value.position ? { servicePositionId: value.position.id, terminalId: value.position.terminalId, terminalLabel: value.position.terminalLabel, locationId: value.position.locationId, locationLabel: value.position.locationLabel } : {}),
      associationId, associationRevision: value.revision, station: value.station };
  }
}
