import { canonicalKindSchema, customerQuerySchema, type CustomerProjection } from "@airline/contracts";
import type { ContextLease } from "@airline/operational-client";
import { fieldEntityKey, fieldRecordTitle, type OperationalFieldsModel, type OperationalFieldsState } from "./fields-controller";
import { catalogActionMessage } from "../../catalog/runtime";
import { catalogProjection, fieldsCatalog, fieldsContext } from "./catalog-fixtures";

/** Story-only view owner. All mutable intent stays in this instance. */
export class CatalogFields implements OperationalFieldsModel {
  private listeners = new Set<() => void>();
  private state: OperationalFieldsState;
  constructor(private lease: ContextLease, empty = false, unavailable = false, readOnly = false, private sourceProjection = catalogProjection) {
    this.state = { runs: [], runId: "", runsLoading: false, runProblem: "", installations: fieldsContext.installations!, namespace: fieldsContext.installation.namespace, kind: sourceProjection.records[0]?.record.kind ?? "passenger", layoutId: "columns", columns: sourceProjection.fields.map(field => field.fieldId), context: readOnly ? { ...fieldsContext, canAdmin: false, canOperate: false, permissions: fieldsContext.permissions.filter(permission => !permission.endsWith(".write")) } : fieldsContext, catalog: { ...fieldsCatalog, fields: sourceProjection.fields, forms: sourceProjection.forms }, projection: empty ? { ...sourceProjection, records: [] } : sourceProjection, selectedEntity: null, loading: false, problem: unavailable ? "Synthetic field coverage is temporarily unavailable." : "", cursor: undefined, previous: [], find: "", filters: [{ fieldId: "", value: "" }], sorts: [{ fieldId: "", direction: "asc" }], live: unavailable ? "disconnected" : "current" };
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<OperationalFieldsState>) { this.state = { ...this.state, ...patch }; for (const listener of this.listeners) listener(); }
  capture = () => this.lease;
  readScope = () => ({ namespace: this.state.namespace });
  fields = () => this.state.catalog?.fields.filter(field => field.entityKind === this.state.kind) ?? [];
  searchFields = () => this.fields();
  visibleRecords = () => this.state.projection?.records.filter(row => `${fieldRecordTitle(row.record)} ${row.record.id}`.toLowerCase().includes(this.state.find.toLowerCase())) ?? [];
  find = (find: string) => this.publish({ find });
  refreshRuns = async () => {};
  chooseRun = async (runId: string) => this.publish({ runId: runId === "runless" ? "" : runId });
  chooseInstallation = (namespace: string) => this.publish({ namespace });
  chooseKind = (kind: string) => { const parsed = canonicalKindSchema.safeParse(kind); if (parsed.success) this.publish({ kind: parsed.data, projection: { ...this.sourceProjection, records: this.sourceProjection.records.filter(row => row.record.kind === kind) }, selectedEntity: null }); };
  chooseLayout = (layoutId: string) => this.publish({ layoutId });
  chooseColumns = (columns: string[]) => this.publish({ columns, projection: this.state.projection ? { ...this.state.projection, fields: this.sourceProjection.fields.filter(field => columns.includes(field.fieldId)) } : null });
  queryFieldIds = () => [...this.state.filters.map(row => row.fieldId), ...this.state.sorts.map(row => row.fieldId)].filter(Boolean);
  chooseFilter = (index: number, fieldId: string) => this.publish({ filters: this.state.filters.map((row, offset) => index === offset ? { ...row, fieldId: fieldId === "none" ? "" : fieldId } : row) });
  filterValue = (index: number, value: string) => this.publish({ filters: this.state.filters.map((row, offset) => index === offset ? { ...row, value } : row) });
  addFilter = () => { if (this.state.filters.length < 5) this.publish({ filters: [...this.state.filters, { fieldId: "", value: "" }] }); };
  removeFilter = (index: number) => this.publish({ filters: this.state.filters.filter((_, offset) => index !== offset) });
  chooseSort = (index: number, fieldId: string) => this.publish({ sorts: this.state.sorts.map((row, offset) => index === offset ? { ...row, fieldId: fieldId === "none" ? "" : fieldId } : row) });
  sortDirection = (index: number, direction: string) => { if (direction === "asc" || direction === "desc") this.publish({ sorts: this.state.sorts.map((row, offset) => index === offset ? { ...row, direction } : row) }); };
  addSort = () => { if (this.state.sorts.length < 3) this.publish({ sorts: [...this.state.sorts, { fieldId: "", direction: "asc" }] }); };
  removeSort = (index: number) => this.publish({ sorts: this.state.sorts.filter((_, offset) => index !== offset) });
  selectEntity = (selectedEntity: string) => { if (this.state.projection?.records.some(row => fieldEntityKey(row.record) === selectedEntity)) this.publish({ selectedEntity }); };
  queryInput = () => customerQuerySchema.parse({ contractVersion: 1, kind: this.state.kind, fields: { required: this.state.columns, optional: [] }, filters: [], sorts: [], limit: 25, reader: { versions: [1], features: [] } });
  refresh = async () => this.publish({ problem: "" });
  query = async () => {};
  next = () => this.publish({ problem: catalogActionMessage });
  previous = () => this.publish({ problem: catalogActionMessage });
  exportPage = async (): Promise<CustomerProjection | null> => this.state.projection;
}
