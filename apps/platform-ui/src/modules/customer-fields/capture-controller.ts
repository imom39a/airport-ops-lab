import { localEditRequestSchema, type CustomerProjection, type FieldDefinition, type LocalChange, type StaffTarget } from "@airline/contracts";
import { createCustomerSchemaClient, StaleContextError, type ContextLease, type NamingCapture, type OperationalTransport } from "@airline/operational-client";
import type { OriginalLocalEditOperation, OriginalOperationsController } from "../../runtime";
import { draftValue, initialFieldDraft, type FieldDraft } from "./field-values";
import { fieldEntityKey, type OperationalFieldsController } from "./fields-controller";

export interface LocalCaptureState {
  localScope: "tenant" | "workspace" | ""; formId: string; drafts: Record<string, FieldDraft>; targets: StaffTarget[];
  busy: boolean; loadingTargets: boolean; message: string; error: string; revision: number;
}
type Row = CustomerProjection["records"][number];
/** Local preparation uses the selected query lease. OriginalOperations owns dispatched intent. */
export class LocalCaptureController {
  private state: LocalCaptureState = { localScope: "", formId: "none", drafts: {}, targets: [], busy: false, loadingTargets: false, message: "", error: "", revision: 0 };
  private listeners = new Set<() => void>();
  private readonly api: ReturnType<typeof createCustomerSchemaClient>;
  private readonly key: string;
  private readonly parent: ContextLease;
  private readonly unlisten: () => void;
  private closed = false;
  private base: { tenant: number; workspace: number };
  constructor(private readonly options: { fields: OperationalFieldsController; row: Row; workspaceId: string; actorId: string; transport: OperationalTransport; originals: OriginalOperationsController; captureNaming: () => Promise<NamingCapture | null> }) {
    this.key = fieldEntityKey(options.row.record); this.parent = options.fields.capture();
    if (!options.row.contributionRevisions) throw Error("Separate contribution scope revisions are unavailable. Refresh this record before capture.");
    this.base = { ...options.row.contributionRevisions };
    this.api = createCustomerSchemaClient(options.transport, options.workspaceId);
    this.unlisten = options.originals.subscribe(() => this.notify());
    this.parent.signal.addEventListener("abort", this.dispose, { once: true });
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private notify() { if (!this.closed) for (const listener of this.listeners) listener(); }
  private publish(patch: Partial<LocalCaptureState>) { if (this.closed) return; this.state = { ...this.state, ...patch }; this.notify(); }
  row = () => this.options.fields.snapshot().projection?.records.find(row => fieldEntityKey(row.record) === this.key);
  fields = (): FieldDefinition[] => {
    const state = this.options.fields.snapshot(), row = this.row();
    return state.projection?.fields.filter(field => field.owner === "local" && field.localScope === this.state.localScope && field.permissions.write.length > 0
      && field.permissions.write.every(permission => state.context?.permissions.includes(permission)) && row?.fields.some(entry => entry.fieldId === field.fieldId)) ?? [];
  };
  forms = () => this.options.fields.snapshot().catalog?.forms.filter(form => form.entityKind === this.row()?.record.kind && form.fieldIds.every(id => this.fields().some(field => field.fieldId === id))) ?? [];
  original = () => this.options.originals.localSnapshot().find(record => record.state !== "terminal" && record.workspaceId === this.options.workspaceId
    && record.request.scope.installationId === this.options.fields.snapshot().context?.installation.id);
  chooseScope = (scope: string) => {
    if (scope !== "tenant" && scope !== "workspace") return;
    this.publish({ localScope: scope, formId: "none", drafts: {}, revision: this.state.revision + 1, error: "", message: "" });
    void this.loadTargets();
  };
  chooseForm = (formId: string) => { if (formId === "none" || this.forms().some(form => form.formId === formId)) this.publish({ formId, revision: this.state.revision + 1, error: "" }); };
  draft = (field: FieldDefinition) => this.state.drafts[field.fieldId] ?? initialFieldDraft(this.row()?.fields.find(entry => entry.fieldId === field.fieldId)?.value);
  update = (field: FieldDefinition, patch: Partial<FieldDraft>) => {
    const current = this.draft(field);
    this.publish({ drafts: { ...this.state.drafts, [field.fieldId]: { ...current, ...patch, ...("zone" in patch || "value" in patch ? { occurrence: "" } : {}) } }, revision: this.state.revision + 1, error: "" });
  };
  private loadTargets = async () => {
    if (!this.fields().some(field => field.type.kind === "reference")) return;
    const lease = this.options.fields.capture(); this.publish({ loadingTargets: true });
    try { const result = await this.api.staffTargets(lease, this.options.fields.readScope()); if (!this.closed && lease.isCurrent()) this.publish({ targets: result.targets }); }
    catch (failure) { if (!this.closed && lease.isCurrent()) this.publish({ targets: [], error: failure instanceof Error ? failure.message : "Approved reference targets are unavailable." }); }
    finally { if (!this.closed && lease.isCurrent()) this.publish({ loadingTargets: false }); }
  };
  reviewCurrent = () => {
    const current = this.row()?.contributionRevisions;
    if (!current) return;
    this.base = { ...current }; this.publish({ drafts: {}, error: "", message: "Current contribution reviewed.", revision: this.state.revision + 1 });
  };
  save = async () => {
    if (this.state.busy || this.original() || this.closed) return;
    const lease = this.options.fields.capture(), state = this.options.fields.snapshot(), row = this.row(), intent = this.state.revision, localScope = this.state.localScope;
    let original: OriginalLocalEditOperation | undefined;
    this.publish({ error: "", message: "" });
    try {
      if (!lease.isCurrent() || !row || !state.context || !localScope) throw Error("Select the current record and its contribution scope.");
      if (row.contributionRevisions?.[localScope] !== this.base[localScope]) throw Error("The current contribution changed. Review current values before saving this intent.");
      const fields = this.fields(), form = this.forms().find(form => form.formId === this.state.formId);
      const editable = form ? fields.filter(field => form.fieldIds.includes(field.fieldId)) : fields;
      const changes: LocalChange[] = editable.filter(field => this.draft(field).mode !== "keep").map(field => {
        const value = draftValue(field, this.draft(field), this.state.targets);
        if (value.state === "unset") return { fieldId: field.fieldId, definitionRevision: field.definitionRevision, op: "unset" };
        if (value.state !== "known" && value.state !== "null") throw Error("Choose a local contribution value.");
        return { fieldId: field.fieldId, definitionRevision: field.definitionRevision, op: "set", value };
      });
      for (const id of form?.requiredFieldIds ?? []) {
        const change = changes.find(change => change.fieldId === id), value = change ? change.op === "unset" ? { state: "unset" } : change.value : row.fields.find(entry => entry.fieldId === id)?.value;
        if (value?.state !== "known") throw Error(`${fields.find(field => field.fieldId === id)?.label ?? "An authorized input"} is required by this local capture form.`);
      }
      if (!changes.length) throw Error("Choose at least one local contribution to change.");
      const request = localEditRequestSchema.parse({ operationId: crypto.randomUUID(), entity: { tenantId: row.record.tenantId, namespace: row.record.namespace, kind: row.record.kind, id: row.record.id },
        scope: { tenantId: row.record.tenantId, installationId: state.context.installation.id, environment: state.context.installation.environment, ...(localScope === "workspace" ? { workspaceId: this.options.workspaceId } : {}), ...(state.context.synthetic ?? {}) },
        schemaRevision: state.context.activeRevision, expectedContributionRevision: this.base[localScope], changes, ...(form ? { formId: form.formId } : {}) });
      this.publish({ busy: true });
      const naming = await this.options.captureNaming();
      if (!lease.isCurrent() || this.closed || this.state.revision !== intent) throw new StaleContextError();
      original = this.options.originals.retainLocal({ kind: "customer-local-edit", realm: lease.context.realm, actorId: this.options.actorId, tenantId: row.record.tenantId,
        workspaceId: this.options.workspaceId, sourceGeneration: state.context.sourceGeneration ?? 0, request, naming });
      const receipt = await this.api.edit(lease, this.options.fields.readScope(), request, naming);
      this.options.originals.settleLocal(original, receipt, lease);
      this.base[localScope] = receipt.contributionRevision;
      if (!this.closed && lease.isCurrent()) this.publish({ message: `Local capture confirmed · contribution ${receipt.contributionRevision}`, error: "",
        ...(this.state.revision === intent ? { drafts: {} } : {}) });
      // Query delivery is a separate observation. Its failure cannot undo a matched Save.
      await this.options.fields.query();
    } catch (failure) {
      if (original) this.options.originals.noteLocalUncertain(original);
      if (!this.closed && lease.isCurrent()) this.publish({ error: failure instanceof Error ? failure.message : "The local capture result cannot be confirmed." });
    } finally { if (!this.closed && lease.isCurrent()) this.publish({ busy: false }); }
  };
  dispose = () => { if (this.closed) return; this.closed = true; this.unlisten(); this.parent.signal.removeEventListener("abort", this.dispose); this.state = { ...this.state, drafts: {}, targets: [], message: "", error: "" }; this.listeners.clear(); };
}
