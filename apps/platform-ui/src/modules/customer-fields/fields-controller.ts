import { canonicalKindSchema, customerQuerySchema, customerSchemaEventSchema, type CanonicalKind, type CustomerFieldCatalog, type CustomerInstallation, type CustomerProjection, type CustomerQuery, type CustomerSchemaContext, type FieldDefinition, type ProductWorkspace } from "@airline/contracts";
import { createCustomerSchemaClient, OperationalContext, RequestError, StaleContextError, type ContextLease, type OperationalTransport } from "@airline/operational-client";
import type { OperatingRun, OperatingRuntimeController } from "../../runtime/contracts";

export interface OperationalFieldsState {
  runs: OperatingRun[]; runId: string; runsLoading: boolean; runProblem: string;
  installations: CustomerInstallation[]; namespace: string; kind: CanonicalKind | ""; layoutId: string; columns: string[];
  context: CustomerSchemaContext | null; catalog: CustomerFieldCatalog | null; projection: CustomerProjection | null;
  selectedEntity: string | null; loading: boolean; problem: string; cursor: string | undefined; previous: (string | undefined)[];
  find: string; filters: { fieldId: string; value: string }[]; sorts: CustomerQuery["sorts"];
  live: "idle" | "opening" | "updating" | "current" | "disconnected" | "unavailable";
}
export const fieldLiveLabels: Record<OperationalFieldsState["live"], string> = { idle: "Live updates inactive", opening: "Opening live updates", updating: "Refreshing selected records", current: "Selected records current", disconnected: "Live updates disconnected", unavailable: "Refresh required" };
export const fieldKindLabels: Record<CanonicalKind, string> = {
  flightLeg: "Flight leg", passengerLeg: "Passenger leg", reservation: "Reservation", entitlement: "Entitlement", bag: "Bag", document: "Document",
  codeshare: "Codeshare", itinerarySegment: "Itinerary segment", acceptance: "Acceptance", seat: "Seat", output: "Output", loading: "Loading",
  boarding: "Boarding", closeout: "Closeout", passenger: "Passenger", reservationMembership: "Reservation membership",
};
export const fieldEntityKey = (record: CustomerProjection["records"][number]["record"]) => JSON.stringify([record.tenantId, record.namespace, record.kind, record.id]);
export function fieldRecordTitle(record: CustomerProjection["records"][number]["record"]) {
  if (record.kind === "flightLeg") return record.data.displayFlight ?? record.data.operatingFlightNumber ?? fieldKindLabels.flightLeg;
  if (record.kind === "passenger") return [record.data.givenName, record.data.familyName].filter(Boolean).join(" ") || fieldKindLabels.passenger;
  if (record.kind === "reservation") return record.data.locator;
  return fieldKindLabels[record.kind];
}
const identity = (context: CustomerSchemaContext) => JSON.stringify([context.installation, context.synthetic, context.permissions, context.permissionRevision, context.sourceGeneration, context.activeRevision, context.canOperate]);
type FieldWitness = { context: CustomerSchemaContext; catalog: CustomerFieldCatalog };
type FieldReadScope = { namespace: string; runId?: string };
const witnessKey = ({ context, catalog }: FieldWitness) => JSON.stringify([identity(context), catalog.viewId, catalog.schemaRevision, catalog.generation]);

/** A selected bounded query owns operational values. Administration remains a separate child. */
export class OperationalFieldsController {
  private state: OperationalFieldsState = { runs: [], runId: "", runsLoading: false, runProblem: "", installations: [], namespace: "", kind: "", layoutId: "columns", columns: [], context: null, catalog: null, projection: null, selectedEntity: null, loading: true, problem: "", cursor: undefined, previous: [], find: "", filters: [{ fieldId: "", value: "" }], sorts: [{ fieldId: "", direction: "asc" }], live: "idle" };
  private readonly listeners = new Set<() => void>();
  private readonly scope: OperationalContext;
  private readonly api: ReturnType<typeof createCustomerSchemaClient>;
  private readonly parent: ContextLease;
  private runResource: ReturnType<OperatingRuntimeController["resource"]> | null = null;
  private readonly unlistenRun: () => void;
  private sequence = 0;
  private closed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private witnessReads: Promise<void> = Promise.resolve();
  private source: EventSource | undefined;
  private sourceKey = "";
  private sourceLifetime: (() => void) | undefined;
  private sourceCursor: string | undefined;
  private streamSequence = 0;
  private pendingQuery: number | undefined;
  private pendingStreamQuery = false;
  constructor(private readonly options: { workspace: ProductWorkspace; transport: OperationalTransport; capture: () => ContextLease; runtime: OperatingRuntimeController }) {
    this.parent = options.capture();
    this.scope = new OperationalContext({ ...this.parent.context, moduleId: "customer-fields", runId: null, installationId: null });
    this.api = createCustomerSchemaClient(options.transport, options.workspace.id);
    this.unlistenRun = options.runtime.subscribe(() => {
      const frame = options.runtime.snapshot();
      this.publish({ runs: frame.runs.map(run => frame.view?.snapshot.runId === run.runId ? { ...run, status: frame.view.snapshot.run.status === "active" ? "active" : "replaced" } : run) });
      if (this.runResource && (frame.view?.snapshot.runId !== this.state.runId || frame.view.snapshot.run.status !== "active")) this.retireRun();
    });
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<OperationalFieldsState>) { if (this.closed) return; this.state = { ...this.state, ...patch }; for (const listener of this.listeners) listener(); }
  capture = (): ContextLease => {
    const parent = this.options.capture(), local = this.scope.capture(), run = this.runResource?.capture();
    return { context: local.context, signal: AbortSignal.any([parent.signal, local.signal, ...(run ? [run.signal] : [])]), isCurrent: () => !this.closed && parent.isCurrent() && local.isCurrent() && (!this.state.runId || !!run?.isCurrent()) };
  };
  readScope = () => ({ namespace: this.state.namespace, ...(this.state.runId ? { runId: this.state.runId } : {}) });
  fields = (): FieldDefinition[] => this.state.catalog?.fields.filter(field => field.entityKind === this.state.kind) ?? [];
  searchFields = () => this.fields().filter(field => field.permissions.search.length > 0 && field.permissions.search.every(right => this.state.context?.permissions.includes(right)));
  visibleRecords = () => this.state.projection?.records.filter(row => `${fieldRecordTitle(row.record)} ${row.record.id} ${row.record.scope.airline} ${row.record.scope.station}`.toLowerCase().includes(this.state.find.toLowerCase())) ?? [];
  find = (value: string) => this.publish({ find: value });
  start = async () => {
    this.parent.signal.addEventListener("abort", this.dispose, { once: true });
    try {
      const lease = this.capture(), context = await this.api.context(lease);
      if (lease.isCurrent() && !this.state.namespace) this.publish({ installations: context.installations ?? [context.installation], loading: false });
      if (this.options.workspace.mode !== "connected") {
        await this.refreshRuns();
        const remembered = this.options.runtime.rememberedRun();
        if (!this.closed && remembered && this.state.runs.some(run => run.runId === remembered && run.status === "active")) await this.chooseRun(remembered);
      }
    } catch (failure) { if (!this.closed) this.publish({ loading: false, problem: failure instanceof Error ? failure.message : "Installation discovery is unavailable." }); }
  };
  refreshRuns = async () => {
    this.publish({ runsLoading: true, runProblem: "" });
    try { await this.options.runtime.refreshRuns(); this.publish({ runs: this.options.runtime.snapshot().runs }); }
    catch (failure) { this.publish({ runs: [], runProblem: failure instanceof Error ? failure.message : "Current assigned runs are unavailable." }); }
    finally { this.publish({ runsLoading: false }); }
  };
  private releaseRun() { const resource = this.runResource; this.runResource = null; resource?.dispose(); }
  private retireRun = () => {
    this.releaseRun();
    this.retire("The selected run changed. Choose an explicitly assigned active run.");
  };
  chooseRun = async (choice: string) => {
    const runId = choice === "runless" ? "" : choice;
    if (runId && !this.state.runs.some(run => run.runId === runId && run.status === "active")) return;
    const sequence = ++this.sequence;
    this.releaseRun(); this.stopStream(); clearTimeout(this.timer); this.timer = undefined;
    this.scope.replace({ ...this.options.capture().context, moduleId: "customer-fields", runId: runId || null, installationId: null });
    this.publish({ runId, installations: [], namespace: "", context: null, catalog: null, projection: null, selectedEntity: null, columns: [], kind: "", layoutId: "columns", cursor: undefined, previous: [], problem: "", find: "", filters: [{ fieldId: "", value: "" }], sorts: [{ fieldId: "", direction: "asc" }], live: "idle", loading: true });
    try {
      if (runId) {
        await this.options.runtime.attach(runId);
        if (this.closed || sequence !== this.sequence) return;
        const resource = this.options.runtime.resource("customer-fields");
        this.runResource = resource;
        resource.capture().signal.addEventListener("abort", () => { if (this.runResource === resource) this.retireRun(); }, { once: true });
      }
      const lease = this.capture(), context = await this.api.context(lease, "", runId || undefined);
      if (!lease.isCurrent() || sequence !== this.sequence || (context.synthetic?.runId ?? "") !== runId) return;
      this.publish({ installations: context.installations ?? [context.installation], loading: false, runProblem: "" });
    } catch (failure) {
      if (!this.closed && sequence === this.sequence) this.retire(failure instanceof Error ? failure.message : "The selected run is unavailable.");
    }
  };
  private installedWitness(): FieldWitness | null {
    return this.state.context && this.state.catalog ? { context: this.state.context, catalog: this.state.catalog } : null;
  }
  private currentWitness(lease: ContextLease, scope: FieldReadScope): Promise<FieldWitness> {
    // Only witness reads are serialized. A held value response must not block retirement.
    const read = this.witnessReads.then(async () => {
      if (!lease.isCurrent()) throw new StaleContextError();
      const before = await this.api.selectedContext(lease, scope), first = await this.api.catalog(lease, scope);
      const context = await this.api.selectedContext(lease, scope), catalog = await this.api.catalog(lease, scope);
      if (!lease.isCurrent() || identity(before) !== identity(context) || first.viewId !== catalog.viewId || first.schemaRevision !== catalog.schemaRevision || first.generation !== catalog.generation
        || catalog.schemaRevision !== context.activeRevision || catalog.fields.some(field => field.tenantId !== this.options.workspace.tenantId)
        || context.installation.namespace !== scope.namespace || (context.synthetic?.runId ?? null) !== (scope.runId ?? null)) throw new StaleContextError();
      if (this.options.transport.realm === "named" && (context.permissionRevision === undefined || context.sourceGeneration === undefined)) throw Error("Current field authority revisions are unavailable.");
      return { context, catalog };
    });
    this.witnessReads = read.then(() => undefined, () => undefined);
    return read;
  }
  private install(witness: FieldWitness) {
    const { context, catalog } = witness;
    this.scope.replace({ ...this.options.capture().context, moduleId: "customer-fields", runId: context.synthetic?.runId ?? null, installationId: context.installation.id,
      sourceGeneration: context.sourceGeneration ?? this.parent.context.sourceGeneration, visibilityVersion: witnessKey(witness) });
    this.publish({ context, catalog, installations: context.installations ?? [context.installation] });
    this.schedule();
  }
  chooseInstallation = (namespace: string) => {
    if (!this.state.installations.some(installation => installation.namespace === namespace)) return;
    ++this.sequence;
    this.stopStream(); clearTimeout(this.timer); this.timer = undefined;
    this.scope.replace({ ...this.options.capture().context, moduleId: "customer-fields", runId: this.state.runId || null, installationId: namespace });
    this.publish({ namespace, context: null, catalog: null, projection: null, selectedEntity: null, columns: [], kind: "", layoutId: "columns", cursor: undefined, previous: [], problem: "", find: "", filters: [{ fieldId: "", value: "" }], sorts: [{ fieldId: "", direction: "asc" }], live: "idle" });
    void this.refresh();
  };
  chooseKind = (input: string) => {
    const kind = canonicalKindSchema.parse(input);
    this.stopStream();
    this.publish({ kind, columns: this.state.catalog?.fields.filter(field => field.entityKind === kind).slice(0, 20).map(field => field.fieldId) ?? [], layoutId: "columns", selectedEntity: null, projection: null, find: "", filters: [{ fieldId: "", value: "" }], sorts: [{ fieldId: "", direction: "asc" }] });
    this.replaceQuery();
  };
  chooseLayout = (layoutId: string) => {
    const layout = this.state.catalog?.layouts.find(layout => layout.layoutId === layoutId && layout.entityKind === this.state.kind);
    if (layoutId !== "columns" && !layout) return;
    this.publish({ layoutId, ...(layout ? { columns: this.mask(layout.fieldIds) } : {}) });
    this.replaceQuery();
  };
  chooseColumns = (columns: string[]) => {
    if (columns.length > 20 || columns.some(id => !this.fields().some(field => field.fieldId === id))) { this.publish({ problem: "Choose at most twenty currently authorized fields." }); return; }
    this.publish({ columns: this.mask(columns), layoutId: "columns" }); this.replaceQuery();
  };
  queryFieldIds = () => [...this.state.filters.map(filter => filter.fieldId), ...this.state.sorts.map(sort => sort.fieldId)].filter(Boolean);
  private mask(columns = this.state.columns, filters = this.state.filters, sorts = this.state.sorts) {
    return [...new Set([...filters.map(filter => filter.fieldId), ...sorts.map(sort => sort.fieldId), ...columns].filter(Boolean))].slice(0, 20);
  }
  chooseFilter = (index: number, value: string) => {
    const fieldId = value === "none" ? "" : value;
    if (!this.state.filters[index] || fieldId && !this.searchFields().some(field => field.fieldId === fieldId && field.type.kind === "text")) return;
    const filters = this.state.filters.map((filter, offset) => offset === index ? { fieldId, value: "" } : filter);
    this.publish({ filters, columns: this.mask(this.state.columns, filters), layoutId: "columns" }); this.replaceQuery();
  };
  filterValue = (index: number, value: string) => {
    if (!this.state.filters[index]) return;
    this.publish({ filters: this.state.filters.map((filter, offset) => offset === index ? { ...filter, value } : filter) }); this.replaceQuery();
  };
  addFilter = () => { if (this.state.filters.length < 5) this.publish({ filters: [...this.state.filters, { fieldId: "", value: "" }] }); };
  removeFilter = (index: number) => { if (this.state.filters.length > 1) { this.publish({ filters: this.state.filters.filter((_, offset) => offset !== index) }); this.replaceQuery(); } };
  chooseSort = (index: number, value: string) => {
    const fieldId = value === "none" ? "" : value;
    if (!this.state.sorts[index] || fieldId && (!this.searchFields().some(field => field.fieldId === fieldId) || this.state.sorts.some((sort, offset) => offset !== index && sort.fieldId === fieldId))) return;
    const sorts = this.state.sorts.map((sort, offset) => offset === index ? { ...sort, fieldId } : sort);
    this.publish({ sorts, columns: this.mask(this.state.columns, this.state.filters, sorts), layoutId: "columns" }); this.replaceQuery();
  };
  sortDirection = (index: number, direction: string) => {
    if (!this.state.sorts[index] || direction !== "asc" && direction !== "desc") return;
    this.publish({ sorts: this.state.sorts.map((sort, offset) => offset === index ? { ...sort, direction } : sort) }); this.replaceQuery();
  };
  addSort = () => { if (this.state.sorts.length < 3) this.publish({ sorts: [...this.state.sorts, { fieldId: "", direction: "asc" }] }); };
  removeSort = (index: number) => { if (this.state.sorts.length > 1) { this.publish({ sorts: this.state.sorts.filter((_, offset) => offset !== index) }); this.replaceQuery(); } };
  selectEntity = (key: string) => { if (this.state.projection?.records.some(row => fieldEntityKey(row.record) === key)) this.publish({ selectedEntity: key }); };
  private replaceQuery() { ++this.sequence; this.publish({ cursor: undefined, previous: [], problem: "" }); void this.query(); }
  queryInput = (): CustomerQuery => {
    if (!this.state.kind) throw Error("Select an operational record type.");
    return customerQuerySchema.parse({ contractVersion: 1, kind: this.state.kind, fields: { required: this.mask(), optional: [] },
      filters: this.state.filters.filter(filter => filter.fieldId && filter.value).map(filter => ({ fieldId: filter.fieldId, op: "startsWith", value: { type: "text", value: filter.value } })), sorts: this.state.sorts.filter(sort => sort.fieldId), limit: 25,
      ...(this.state.cursor ? { cursor: this.state.cursor } : {}), reader: { versions: [1], features: ["typed-fields-v1", "local-capture-v1", "references-v1"] } });
  };
  private validProjection(projection: CustomerProjection, witness: FieldWitness, scope: FieldReadScope, kind?: CanonicalKind, viewId = witness.catalog.viewId) {
    return projection.schemaRevision === witness.context.activeRevision && projection.generation === witness.catalog.generation && projection.viewId === viewId
      && projection.sourceGeneration === witness.context.sourceGeneration && projection.fields.length <= 20
      && projection.records.every(row => row.record.tenantId === this.options.workspace.tenantId && row.record.namespace === scope.namespace && (!kind || row.record.kind === kind));
  }
  private async revalidate(lease: ContextLease, scope: FieldReadScope, expected: FieldWitness): Promise<boolean> {
    try {
      const current = await this.currentWitness(lease, scope);
      if (!lease.isCurrent()) return false;
      if (witnessKey(current) !== witnessKey(expected)) throw new StaleContextError();
      return true;
    } catch (failure) {
      if (lease.isCurrent()) this.retire(failure instanceof StaleContextError ? "Current field access changed." : failure instanceof Error ? failure.message : "Current field access is unavailable.");
      return false;
    }
  }
  private stopStream() {
    const source = this.source; this.source = undefined; this.sourceKey = "";
    this.sourceLifetime?.(); this.sourceLifetime = undefined; source?.close();
    this.sourceCursor = undefined; ++this.streamSequence; this.pendingStreamQuery = false;
  }
  private observe(lease: ContextLease, scope: FieldReadScope, witness: FieldWitness, input: CustomerQuery) {
    const key = JSON.stringify([witnessKey(witness), scope, input.kind, input.fields, input.reader]);
    if (this.source && key === this.sourceKey) return;
    this.stopStream();
    const source = new EventSource(this.api.eventsUrl(scope, { fields: [...input.fields.required, ...input.fields.optional], reader: input.reader }), { withCredentials: true });
    this.source = source; this.sourceKey = key; this.publish({ live: "opening" });
    const close = () => { if (this.source === source) this.stopStream(); };
    lease.signal.addEventListener("abort", close, { once: true });
    this.sourceLifetime = () => lease.signal.removeEventListener("abort", close);
    const receive = (name: "snapshot" | "replacement" | "context") => (message: Event) => {
      if (this.source !== source || !lease.isCurrent()) return;
      try {
        if (!(message instanceof MessageEvent) || typeof message.data !== "string") throw Error("The live field update is invalid.");
        const data: unknown = JSON.parse(message.data);
        const event = customerSchemaEventSchema.parse(name === "context" ? { event: name, data } : { event: name, id: message.lastEventId, data });
        if (event.event === "context") { this.retire("Current field access changed."); return; }
        if (!this.validProjection(event.data, witness, scope)) throw new StaleContextError();
        if (this.sourceCursor === event.id && event.event !== "snapshot") return;
        this.sourceCursor = event.id;
        // A producer frame invalidates the query. Its records never become a UI page.
        if (this.state.projection?.cursor === event.id) {
          this.publish({ live: this.pendingQuery === undefined && !this.state.loading ? "current" : "updating" });
          return;
        }
        ++this.streamSequence;
        this.publish({ cursor: undefined, previous: [], live: "updating" });
        if (this.pendingQuery !== undefined) this.pendingStreamQuery = true;
        else void this.query();
      } catch (failure) {
        this.retire(failure instanceof Error ? failure.message : "The live field update is unavailable.");
      }
    };
    source.addEventListener("snapshot", receive("snapshot")); source.addEventListener("replacement", receive("replacement")); source.addEventListener("context", receive("context"));
    source.addEventListener("open", () => { if (this.source === source && lease.isCurrent()) this.publish({ live: this.sourceCursor ? "updating" : "opening" }); });
    source.addEventListener("error", () => { if (this.source === source && lease.isCurrent()) this.publish({ live: "disconnected" }); });
  }
  refresh = async () => {
    if (!this.state.namespace || this.closed) return;
    const sequence = ++this.sequence, initial = this.capture(), scope = this.readScope();
    this.stopStream();
    this.publish({ loading: true, problem: "" });
    try {
      const witness = await this.currentWitness(initial, scope), installed = this.installedWitness();
      if (!initial.isCurrent() || sequence !== this.sequence) return;
      if (!installed || witnessKey(witness) !== witnessKey(installed)) {
        this.stopStream();
        this.publish({ projection: null, selectedEntity: null, cursor: undefined, previous: [], live: this.state.kind ? "opening" : "idle" });
        this.install(witness);
      } else {
        this.publish({ context: witness.context, catalog: witness.catalog });
      }
      this.publish({ loading: false, problem: "" });
      if (this.state.kind) await this.query();
    } catch (failure) {
      if (sequence !== this.sequence || this.closed) return;
      this.retire(failure instanceof Error ? failure.message : "The selected installation is unavailable.");
    }
  };
  query = async () => {
    const witness = this.installedWitness();
    if (!this.state.kind || !witness || this.closed) return;
    const sequence = ++this.sequence, lease = this.capture(), scope = this.readScope(), input = this.queryInput();
    this.pendingQuery = sequence; this.publish({ loading: true, problem: "" });
    let notice = this.streamSequence;
    try {
      this.observe(lease, scope, witness, input); notice = this.streamSequence;
      if (this.source?.readyState === EventSource.OPEN) this.publish({ live: "updating" });
      const projection = await this.api.query(lease, scope, input);
      if (!lease.isCurrent() || sequence !== this.sequence) return;
      if (!await this.revalidate(lease, scope, witness) || sequence !== this.sequence) return;
      if (!this.validProjection(projection, witness, scope, input.kind) || projection.records.length > input.limit
        || projection.fields.some(field => ![...input.fields.required, ...input.fields.optional].includes(field.fieldId))) throw new StaleContextError();
      if (notice !== this.streamSequence && projection.cursor !== this.sourceCursor) { this.pendingStreamQuery = true; return; }
      this.pendingStreamQuery = false;
      const live = this.source?.readyState === EventSource.OPEN ? this.sourceCursor ? "current" : "opening" : this.state.live === "disconnected" ? "disconnected" : "opening";
      this.publish({ projection, loading: false, problem: "", live, selectedEntity: projection.records.some(row => fieldEntityKey(row.record) === this.state.selectedEntity) ? this.state.selectedEntity : null });
    } catch (failure) {
      if (!lease.isCurrent() || sequence !== this.sequence) return;
      if (failure instanceof StaleContextError) { this.retire(failure.message); return; }
      if (!await this.revalidate(lease, scope, witness) || sequence !== this.sequence) return;
      const response = failure instanceof RequestError && failure.response && typeof failure.response === "object" ? failure.response : null;
      const error = response && "error" in response && response.error && typeof response.error === "object" ? response.error : null;
      const invalidContinuation = failure instanceof RequestError && error && "code" in error
        && (failure.status === 409 && error.code === "VIEW_REPLACEMENT_REQUIRED" || failure.status === 410 && error.code === "CURSOR_EXPIRED");
      if (input.cursor && invalidContinuation) {
        // A replaced or expired continuation owns an older bounded page, even if its producer notice is delayed.
        // Current authority was revalidated above; one cursorless query retains the user's controls.
        this.publish({ cursor: undefined, previous: [] }); this.pendingStreamQuery = true; return;
      }
      if (this.pendingStreamQuery || notice !== this.streamSequence) { this.pendingStreamQuery = true; return; }
      this.publish({ loading: false, live: this.state.live === "disconnected" ? "disconnected" : "updating", problem: failure instanceof Error ? failure.message : "The selected query is unavailable." });
    } finally {
      if (this.pendingQuery === sequence) {
        this.pendingQuery = undefined;
        if (this.pendingStreamQuery && lease.isCurrent() && this.installedWitness()) {
          this.pendingStreamQuery = false; this.publish({ cursor: undefined, previous: [] }); void this.query();
        }
      }
    }
  };
  next = () => {
    if (this.state.loading || !this.state.projection?.nextCursor) return;
    this.publish({ previous: [...this.state.previous, this.state.cursor], cursor: this.state.projection.nextCursor, selectedEntity: null, projection: null }); void this.query();
  };
  previous = () => {
    if (this.state.loading || !this.state.previous.length) return;
    this.publish({ cursor: this.state.previous.at(-1), previous: this.state.previous.slice(0, -1), selectedEntity: null, projection: null }); void this.query();
  };
  exportPage = async (): Promise<CustomerProjection | null> => {
    const lease = this.capture(), scope = this.readScope(), witness = this.installedWitness(), sequence = this.sequence, page = this.state.previous.length;
    if (!witness || !this.state.projection) return null;
    try {
      const input = this.queryInput();
      let result = await this.api.export(lease, scope, { ...input, cursor: undefined });
      // The first authorized export response owns this purpose's view identity.
      const exportViewId = result.viewId;
      // Read cursors confer no export authority. Traverse only this export's own bounded pages.
      for (let offset = 0; offset < page; offset++) {
        if (!lease.isCurrent() || sequence !== this.sequence || !result.nextCursor || result.viewId !== exportViewId) throw new StaleContextError();
        result = await this.api.export(lease, scope, { ...input, cursor: result.nextCursor });
      }
      if (!lease.isCurrent() || sequence !== this.sequence) return null;
      if (!await this.revalidate(lease, scope, witness) || sequence !== this.sequence) return null;
      if (!this.validProjection(result, witness, scope, input.kind, exportViewId) || result.records.length > input.limit
        || result.fields.some(field => ![...input.fields.required, ...input.fields.optional].includes(field.fieldId))) throw new StaleContextError();
      return result;
    } catch (failure) {
      if (!lease.isCurrent() || sequence !== this.sequence) return null;
      if (failure instanceof StaleContextError) this.retire(failure.message);
      else if (await this.revalidate(lease, scope, witness) && sequence === this.sequence) this.publish({ problem: failure instanceof Error ? failure.message : "The separately authorized export is unavailable." });
      return null;
    }
  };
  private retire(problem: string) {
    ++this.sequence;
    this.stopStream(); clearTimeout(this.timer); this.timer = undefined;
    this.scope.replace({ ...this.options.capture().context, moduleId: "customer-fields", installationId: this.state.namespace, visibilityVersion: `unavailable:${this.sequence}` });
    this.publish({ context: null, catalog: null, projection: null, selectedEntity: null, cursor: undefined, previous: [], loading: false, problem: `${problem} Refresh records to review current access.`, live: "unavailable" });
  }
  private schedule() {
    if (this.closed || this.timer || !this.installedWitness()) return;
    this.timer = setTimeout(async () => {
      this.timer = undefined;
      const witness = this.installedWitness();
      if (witness) await this.revalidate(this.capture(), this.readScope(), witness);
      this.schedule();
    }, 1000);
  }
  dispose = () => { if (this.closed) return; this.closed = true; ++this.sequence; this.unlistenRun(); this.releaseRun(); clearTimeout(this.timer); this.stopStream(); this.scope.close(); this.parent.signal.removeEventListener("abort", this.dispose); this.state = { ...this.state, context: null, catalog: null, projection: null }; this.listeners.clear(); };
}

/** Public view contract. Presentation does not depend on the concrete live owner. */
export type OperationalFieldsModel = Pick<OperationalFieldsController, Exclude<keyof OperationalFieldsController, "start" | "dispose">>;
