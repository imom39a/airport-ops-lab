import { useCallback, useEffect, useRef, useState } from "react";
import type { CanonicalKind, CustomerFieldCatalog, CustomerProjection, FieldDefinition, FieldValue, LocalEditRequest, PartyReceipt, PartyRequest, SchemaBundle, TypedValue } from "../../../packages/contracts/src/customer-schema";
import type { Desk } from "./presentation";
import type { Workspace, SourceSnapshot } from "./platform-api";
import { RequestError } from "./api";
import { namingCaptureKey } from "./client-naming";

type SchemaAccess = { installation: { id: string; namespace: string; environment: string }; installations?: { id: string; namespace: string; environment: string }[]; synthetic?: { runId: string; resetGeneration: number }; permissions: string[]; canAdmin: boolean; canOperate: boolean; activeRevision: number };
type Registry = { permissions: { id: string; label: string }[]; activeRevision: number; bundle: SchemaBundle | null };
type StaffTarget = { id: string; tenantId: string; namespace: string; label?: string; available: boolean };
const fieldRights = ["read", "write", "search", "export", "ai"] as const;
const rightId = (right: string) => `customer.fields.${right}`;
const valueText = (value: FieldValue, label?: string): string => {
  if (value.state === "known") return value.value.type === "reference" ? label ?? value.value.value.id : String(value.value.value);
  return value.state === "null" ? "None" : value.state === "unset" ? "Not captured" : value.state === "quarantined" ? "Mapping needs review" : "Unavailable";
};
const recordTitle = (record: CustomerProjection["records"][number]["record"]) => {
  if (record.kind === "flightLeg") return `${record.data.displayFlight ?? record.data.operatingFlightNumber ?? "Flight"} · ${record.data.gate ?? "Gate unavailable"}`;
  if (record.kind === "passenger") return [record.data.givenName, record.data.familyName].filter(Boolean).join(" ") || "Passenger details unavailable";
  if (record.kind === "reservation") return record.data.locator;
  return `${record.kind === "passengerLeg" ? "Passenger leg" : record.kind} · ${record.id.slice(0, 8)}`;
};
const partyReadinessText = (action: "checkIn" | "board", readiness?: NonNullable<CustomerProjection["records"][number]["actions"]>[number]): string => {
  if (readiness?.available) return "Ready";
  const reasons: Record<string, string> = {
    ALREADY_ACCEPTED: "This passenger is already checked in.",
    ALREADY_BOARDED: "This passenger is already boarded.",
    FORBIDDEN: "Your current role cannot submit this action.",
    CAPABILITY_UNAVAILABLE: "This source does not support the action.",
    DISPATCH_FENCED: "The approved action source is unavailable.",
    PARTY_ACTION_NOT_APPROVED: "Operational approval is required.",
    SOURCE_DISPATCH_PAUSED: "Source dispatch is paused.",
    SOURCE_NOT_READY: "The source needs healthy operational facts.",
    SOURCE_STALE: "Refresh the source facts.",
    CAPABILITY_QUOTA_UNAVAILABLE: "The source request limit cannot support the action.",
    PARTY_REQUIRED_FACT_UNAUTHORIZED: "Access to required operational facts is missing.",
    PARTY_TARGET_UNRESOLVED: "A confirmed passenger and operating flight relationship is required.",
    REVISION_CONFLICT: "Refresh this passenger record.",
  };
  if (readiness?.code === "PARTY_REQUIRED_FACT_UNAVAILABLE") return action === "board"
    ? "Boarding requires acceptance, valid entitlement and a confirmed flight."
    : "Check-in requires valid entitlement and a confirmed flight.";
  return reasons[readiness?.code ?? ""] ?? "Current action readiness is unavailable.";
};

/** Customer fields share one workstation; publication never changes operational authority. */
export function CustomerSchemaWorkbench({ desk, workspace, runId }: { desk: Desk; workspace: Workspace; runId?: string }) {
  const path = `/platform/workspaces/${workspace.id}`;
  const [namespace, setNamespace] = useState("");
  const params = new URLSearchParams({ ...(runId ? { runId } : {}), ...(namespace ? { namespace } : {}) });
  const suffix = params.size ? `?${params}` : "";
  const endpoint = (route: string) => `${path}/customer-schema/${route}${suffix}`;
  const [kind, setKind] = useState<CanonicalKind>("passengerLeg");
  const [access, setAccess] = useState<SchemaAccess | null>(null);
  const [registry, setRegistry] = useState<Registry | null>(null);
  const [catalog, setCatalog] = useState<CustomerFieldCatalog | null>(null);
  const [fieldIds, setFieldIds] = useState<string[] | null>(null);
  const [fieldLayout, setFieldLayout] = useState("");
  const [projection, setProjection] = useState<CustomerProjection | null>(null);
  const [draftPreview, setDraftPreview] = useState<CustomerProjection | null>(null);
  const [source, setSource] = useState<SourceSnapshot | null>(null);
  const [staff, setStaff] = useState<StaffTarget[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [recordId, setRecordId] = useState("");
  const [search, setSearch] = useState("");
  const [filterField, setFilterField] = useState("");
  const [filterValue, setFilterValue] = useState("");
  const [pageCursor, setPageCursor] = useState<string | undefined>();
  const [editField, setEditField] = useState("");
  const [editValue, setEditValue] = useState("");
  const [editPresence, setEditPresence] = useState("set");
  const [party, setParty] = useState<PartyReceipt | null>(null);
  const partyKey = `customer-party:${workspace.id}:${desk.session?.actorId}`;
  const [originalParty, setOriginalParty] = useState<PartyRequest | null>(() => {
    try { return JSON.parse(sessionStorage.getItem(partyKey) ?? "null"); } catch { return null; }
  });
  const editKey = `customer-edit:${workspace.id}:${desk.session?.actorId}:${runId ?? "connected"}`;
  const [pendingEdit, setPendingEdit] = useState<LocalEditRequest | null>(() => {
    try { return JSON.parse(sessionStorage.getItem(editKey) ?? "null"); } catch { return null; }
  });
  const retainEdit = (request: LocalEditRequest | null) => {
    if (request) sessionStorage.setItem(editKey, JSON.stringify(request));
    else { sessionStorage.removeItem(editKey); sessionStorage.removeItem(namingCaptureKey(editKey)); }
    setPendingEdit(request);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [fieldKey, setFieldKey] = useState("assistance-owner");
  const [label, setLabel] = useState("Assistance owner");
  const [meaning, setMeaning] = useState("Staff member coordinating local passenger assistance.");
  const [type, setType] = useState<FieldDefinition["type"]["kind"]>("reference");
  const [owner, setOwner] = useState<"local" | "provider">("local");
  const [localScope, setLocalScope] = useState<"tenant" | "workspace">("tenant");
  const [sourceAttribute, setSourceAttribute] = useState("handlingContract");
  const [requiredCapture, setRequiredCapture] = useState(false);
  const [placement, setPlacement] = useState<"columns" | "details">("columns");
  const [enumCodes, setEnumCodes] = useState("standard, priority");
  const [unit, setUnit] = useState("kg");
  const [grantActor, setGrantActor] = useState(desk.session?.actorId ?? "");
  const [grantRights, setGrantRights] = useState<string[]>([]);
  const grantInstallation = useRef("");
  if (access) grantInstallation.current = access.installation.id;
  const grantContext = JSON.stringify([path, suffix, grantActor, grantInstallation.current]);
  const grantDraft = useRef({ context: "", version: 0, dirty: false });
  const [reconnect, setReconnect] = useState(0);
  const currentProjection = useRef<CustomerProjection | null>(null);
  const sequence = useRef(0);
  const active = useRef(true);
  const contextKey = JSON.stringify([path, suffix, kind, filterField, filterValue, pageCursor, fieldIds]);
  const latestContext = useRef(contextKey);
  latestContext.current = contextKey;
  const latestLoad = useRef<() => Promise<void>>(async () => {});
  const load = useCallback(async () => {
    const current = ++sequence.current;
    const isCurrent = () => active.current && current === sequence.current && latestContext.current === contextKey;
    try {
      const nextAccess = await desk.request<SchemaAccess>(`${path}/customer-schema/context${suffix}`);
      if (!nextAccess.permissions.includes("schema.preview")) {
        const nextRegistry = nextAccess.canAdmin ? await desk.request<Registry>(`${path}/customer-schema/registry${suffix}`) : null;
        if (!isCurrent()) return;
        setAccess(nextAccess); setRegistry(nextRegistry); setCatalog(null); currentProjection.current = null; setProjection(null); setDraftPreview(null); setStaff([]); setSource(null); setSelected([]); setRecordId(""); setEditField(""); setEditValue("");
        setMessage("Assign field preview permission to open operational records."); setError(""); return;
      }
      const [nextRegistry, metadata, nextStaff, nextSource] = await Promise.all([
        nextAccess.canAdmin ? desk.request<Registry>(`${path}/customer-schema/registry${suffix}`) : Promise.resolve(null),
        desk.request<CustomerFieldCatalog>(`${path}/customer-schema/field-catalog${suffix}`),
        nextAccess.permissions.includes("staff.reference.read") ? desk.request<{ targets: StaffTarget[] }>(`${path}/customer-schema/staff-targets${suffix}`).then((result) => result.targets) : Promise.resolve([]),
        workspace.mode === "connected" ? desk.request<SourceSnapshot>(`${path}/snapshot`) : Promise.resolve(null),
      ]);
      if (!isCurrent()) return;
      const available = metadata.fields.filter((field) => field.entityKind === kind);
      const filtered = available.find((field) => field.fieldId === filterField && field.type.kind === "text" && field.permissions.search.length > 0 && field.permissions.search.every((right) => nextAccess.permissions.includes(right)));
      const chosen = fieldIds === null ? available : available.filter((field) => fieldIds.includes(field.fieldId));
      // A filter also consumes the shared twenty-field query budget.
      const fields = [...(filtered ? [filtered] : []), ...chosen.filter((field) => field.fieldId !== filtered?.fieldId)].slice(0, 20);
      const next = await desk.request<CustomerProjection>(`${path}/customer-schema/query${suffix}`, {
        contractVersion: 1, kind, fields: { required: [], optional: fields.map((field) => field.fieldId) },
        filters: filtered && filterValue ? [{ fieldId: filtered.fieldId, op: "startsWith", value: { type: "text", value: filterValue } }] : [],
        sorts: [], limit: 25, ...(pageCursor ? { cursor: pageCursor } : {}), reader: { versions: [1], features: [] },
      });
      if (!isCurrent()) return;
      setAccess(nextAccess); setRegistry(nextRegistry); setCatalog(metadata); setStaff(nextStaff); setSource(nextSource);
      const previous = currentProjection.current;
      if (previous && (previous.viewId !== next.viewId || previous.generation !== next.generation || previous.sourceGeneration !== next.sourceGeneration)) {
          setSelected([]); setEditField(""); setEditValue(""); setRecordId(""); setDraftPreview(null);
      }
      currentProjection.current = next; setProjection(next);
      setError("");
    } catch (failure) { if (isCurrent()) throw failure; }
  }, [desk.request, path, suffix, kind, filterField, filterValue, pageCursor, workspace.mode, fieldIds, contextKey]);
  latestLoad.current = load;
  useEffect(() => {
    active.current = true;
    void load().catch((failure: Error) => { if (active.current && latestContext.current === contextKey) { setProjection(null); setCatalog(null); setDraftPreview(null); setStaff([]); setError(failure.message); } });
    return () => { active.current = false; sequence.current++; };
  }, [load]);
  useEffect(() => {
    try { setPendingEdit(JSON.parse(sessionStorage.getItem(editKey) ?? "null")); } catch { setPendingEdit(null); }
  }, [editKey]);
  useEffect(() => {
    if (grantDraft.current.context !== grantContext) {
      grantDraft.current = { context: grantContext, version: grantDraft.current.version + 1, dirty: false };
      setGrantRights([]);
    }
    // Refresh authority independently, but preserve edits made after a permission save began.
    if (!grantDraft.current.dirty && grantActor === desk.session?.actorId && access && (!namespace || access.installation.namespace === namespace)) setGrantRights(access.permissions);
  }, [grantContext, grantActor, desk.session?.actorId, access, namespace]);
  useEffect(() => {
    if (!access?.permissions.includes("schema.preview")) return;
    let refresh: ReturnType<typeof setTimeout> | undefined;
    const stream = new EventSource(`/api/v1${path}/customer-schema/events${suffix}`);
    const changed = () => { clearTimeout(refresh); refresh = setTimeout(() => { const context = latestContext.current; void latestLoad.current().catch(() => { if (active.current && latestContext.current === context) { setProjection(null); setCatalog(null); setSelected([]); setStaff([]); } }); }, 100); };
    stream.addEventListener("snapshot", changed); stream.addEventListener("replacement", changed);
    stream.addEventListener("context", () => {
      stream.close(); sequence.current++; currentProjection.current = null; setProjection(null); setCatalog(null); setDraftPreview(null); setStaff([]); setSelected([]); setAccess(null); setRegistry(null); setParty(null); setRecordId(""); setEditField(""); setEditValue("");
      setMessage("Access or source context changed. Loading the authorized view.");
      const context = latestContext.current;
      void latestLoad.current().catch((failure: Error) => { if (active.current && latestContext.current === context) setError(failure.message); });
    });
    stream.onerror = () => { stream.close(); setMessage("Live view disconnected. Refresh to reconnect."); };
    return () => { clearTimeout(refresh); stream.close(); };
  }, [path, suffix, load, access?.permissions.includes("schema.preview"), reconnect]);
  const action = async (work: () => Promise<void>, refresh = true) => {
    setBusy(true); setError(""); setMessage("");
    try { await work(); if (refresh && active.current) await latestLoad.current(); } catch (failure) { setError(failure instanceof Error ? failure.message : "The operation could not be completed."); }
    finally { setBusy(false); }
  };
  const row = projection?.records.find((row) => row.record.id === recordId && row.record.kind === kind);
  const selectedRows = projection?.records.filter((row) => selected.includes(row.record.id) && row.record.kind === "passengerLeg") ?? [];
  const canSubmitParty = (actionName: "checkIn" | "board") => !!access?.canOperate && selectedRows.length > 0
    && selectedRows.every((row) => row.actions?.some((action) => action.action === actionName && action.available));
  const visibleFields = projection?.fields.filter((field) => field.entityKind === kind) ?? [];
  const columnFields = visibleFields.filter((field) => !projection?.layouts.some((layout) => layout.fieldIds.includes(field.fieldId)) || projection.layouts.some((layout) => layout.placement === "columns" && layout.fieldIds.includes(field.fieldId)));
  const definition = row && projection?.fields.find((field) => field.fieldId === editField && field.entityKind === row.record.kind && row.fields.some((entry) => entry.fieldId === field.fieldId));
  const canEdit = definition?.owner === "local" && definition.permissions.write.length > 0 && definition.permissions.write.every((right) => access?.permissions.includes(right));
  const catalogFields = catalog?.fields.filter((field) => field.entityKind === kind) ?? [];
  const selectedFieldIds = [...(catalogFields.some((field) => field.fieldId === filterField) ? [filterField] : []), ...catalogFields.filter((field) => (fieldIds === null || fieldIds.includes(field.fieldId)) && field.fieldId !== filterField).map((field) => field.fieldId)].slice(0, 20);
  const textFields = catalog?.fields.filter((field) => field.entityKind === kind && field.type.kind === "text" && field.permissions.search.length > 0 && field.permissions.search.every((right) => access?.permissions.includes(right))) ?? [];
  const toValue = (field: FieldDefinition, input: string): TypedValue => {
    switch (field.type.kind) {
      case "boolean": return { type: "boolean", value: input === "true" };
      case "integer": {
        if (!/^[+-]?\d+$/.test(input.trim()) || !Number.isSafeInteger(Number(input))) throw new Error("Enter a whole number. Blank values are not captured as zero.");
        const value = Number(input);
        if (field.type.minimum !== undefined && value < field.type.minimum || field.type.maximum !== undefined && value > field.type.maximum) throw new Error("Enter a whole number within the field's allowed range.");
        return { type: "integer", value };
      }
      case "decimal": return { type: "decimal", value: input };
      case "measurement": return { type: "measurement", value: input, unit: field.type.unit };
      case "reference": {
        const target = staff.find((target) => target.id === input);
        if (!target) throw new Error("Choose an available approved staff member.");
        return { type: "reference", value: { tenantId: target.tenantId, namespace: target.namespace, kind: "staffActor", id: target.id } };
      }
      case "instant": return { type: "instant", value: new Date(input).toISOString() };
      default: return { type: field.type.kind, value: input };
    }
  };
  const saveLocal = async (formId?: string) => {
    if (pendingEdit || sessionStorage.getItem(editKey)) throw new Error("Recover the original local save before submitting another edit.");
    if (!row || !definition || !canEdit || !access || !projection) return;
    const entity = { tenantId: row.record.tenantId, namespace: row.record.namespace, kind: row.record.kind, id: row.record.id };
    const request: LocalEditRequest = { operationId: crypto.randomUUID(), entity, scope: { tenantId: workspace.tenantId, installationId: access.installation.id, environment: access.installation.environment, ...(definition.localScope === "workspace" ? { workspaceId: workspace.id } : {}), ...(access.synthetic ?? {}) }, schemaRevision: projection.schemaRevision,
      expectedContributionRevision: row.contributionRevisions?.[definition.localScope ?? "tenant"] ?? row.contributionRevision,
      changes: [editPresence === "unset" ? { op: "unset", fieldId: definition.fieldId, definitionRevision: definition.definitionRevision } : { op: "set", fieldId: definition.fieldId, definitionRevision: definition.definitionRevision, value: editPresence === "null" ? { state: "null" } : { state: "known", value: toValue(definition, editValue) } }], ...(formId ? { formId } : {}),
    };
    const namingContext = desk.captureNaming(workspace.id);
    sessionStorage.setItem(namingCaptureKey(editKey), JSON.stringify(namingContext));
    retainEdit(request);
    try { await desk.request(endpoint("edits"), request, namingContext); }
    catch (failure) { if (failure instanceof RequestError && failure.status >= 400 && failure.status < 500) retainEdit(null); throw failure; }
    retainEdit(null); setMessage(formId ? "Local capture completed." : "Field saved. Operational status is unchanged.");
  };
  const submitParty = async (actionName: "checkIn" | "board") => {
    const targets = selectedRows;
    if (!canSubmitParty(actionName)) throw new Error("Every selected passenger must be ready for this action. Review the passenger readiness explanations.");
    const base = { contractVersion: 1 as const, operationId: crypto.randomUUID() };
    const request: PartyRequest = actionName === "checkIn" ? { ...base, action: "checkIn", items: targets.map(({ record }) => ({ itemId: record.id, passengerLegId: record.id, expectedRevision: record.revision, input: {} })) } : { ...base, action: "board", items: targets.map(({ record }) => {
      const target = record.relationships.operatingLegId;
      if (!target) throw new Error("This passenger leg has no confirmed operating flight relationship.");
      return { itemId: record.id, passengerLegId: record.id, expectedRevision: record.revision, input: { operatingLegId: target.id } };
    }) };
    const namingContext = desk.captureNaming(workspace.id);
    sessionStorage.setItem(namingCaptureKey(partyKey), JSON.stringify(namingContext));
    sessionStorage.setItem(partyKey, JSON.stringify(request)); setOriginalParty(request);
    let receipt: PartyReceipt;
    try { receipt = await desk.request<PartyReceipt>(`${path}/party-operations`, request, namingContext); }
    catch (failure) { if (failure instanceof RequestError && failure.status >= 400 && failure.status < 500) { setOriginalParty(null); sessionStorage.removeItem(partyKey); } throw failure; }
    setParty(receipt); setMessage("Request recorded. Review each passenger outcome.");
  };
  const prepareFieldBundle = async (): Promise<SchemaBundle | undefined> => {
    if (!access || !registry) return;
    for (const right of fieldRights) if (!registry.permissions.some((permission) => permission.id === rightId(right))) await desk.request(endpoint("registry"), { id: rightId(right), label: `Customer fields: ${right}` });
    const fieldNamespace = `custom.${workspace.tenantId}`;
    const fieldId = `${fieldNamespace}.${kind}.${fieldKey}`;
    const fieldType: FieldDefinition["type"] = type === "text" ? { kind: "text", minLength: 0, maxLength: 256 } : type === "integer" ? { kind: "integer", minimum: -1000000, maximum: 1000000 } : type === "decimal" ? { kind: "decimal", precision: 18, scale: 6 } : type === "measurement" ? { kind: "measurement", precision: 18, scale: 6, unit, conversion: "none", rounding: "reject" } : type === "enum" ? { kind: "enum", values: enumCodes.split(",").map((code) => code.trim()).filter(Boolean) } : type === "reference" ? { kind: "reference", targetKinds: ["staffActor"], namespace: "tenant-staff", cardinality: "one", lifecycle: "unavailable-on-missing" } : type === "instant" ? { kind: "instant", precision: "millisecond" } : { kind: type };
    const field: FieldDefinition = { fieldId, namespace: fieldNamespace, tenantId: workspace.tenantId, entityKind: kind, definitionRevision: 1, label, meaning, owner, ...(owner === "local" ? { localScope } : {}), type: fieldType, nullable: true, applicability: { airlines: workspace.airlines, stations: workspace.stations, workspaceIds: owner === "local" && localScope === "workspace" ? [workspace.id] : [] }, permissions: { read: [rightId("read")], write: owner === "local" ? [rightId("write")] : [], search: [rightId("search")], export: [rightId("export")], ai: [rightId("ai")] }, dependencies: [], lifecycle: "active" };
    const previous = registry.bundle;
    if (previous?.fields.some((field) => field.fieldId === fieldId)) throw new Error("That field already exists. Use a new identity for a different meaning.");
    return { contractVersion: 1, tenantId: workspace.tenantId, bundleId: previous?.bundleId ?? crypto.randomUUID(), revision: registry.activeRevision + 1, fields: [...(previous?.fields ?? []), field], forms: [...(previous?.forms ?? []), ...(requiredCapture && owner === "local" ? [{ formId: `capture.${kind}.${fieldKey}`, entityKind: kind, label: `${label} capture`, fieldIds: [fieldId], requiredFieldIds: [fieldId] }] : [])], layouts: [...(previous?.layouts ?? []), { layoutId: `layout.${kind}.${fieldKey}`, entityKind: kind, label, fieldIds: [fieldId], placement }], packs: previous?.packs ?? [], mappings: [...(previous?.mappings ?? []), ...(owner === "provider" ? [{ fieldId, sourceKind: kind, namespace: access.installation.namespace, selector: [sourceAttribute], conversion: "identity" as const, onInvalid: "quarantine" as const }] : [])] };
  };
  const publishField = async () => {
    const bundle = await prepareFieldBundle();
    if (!bundle || !registry) return;
    await desk.request(endpoint("drafts"), bundle);
    await desk.request(endpoint("publish"), { expectedActiveRevision: registry.activeRevision, bundle });
    setDraftPreview(null);
    setMessage(`${label} published. Assign field permissions to make it available to a desk.`);
  };
  return <div className="customer-schema-workbench">
    <section className="sheet">
      <div className="section-heading"><div><div className="eyebrow">Customer workspace</div><h2>Operational fields</h2><p>Shared operational records with your authorized customer attributes.</p></div><button disabled={busy} onClick={() => { setPageCursor(undefined); setReconnect((current) => current + 1); void action(() => latestLoad.current(), false); }}>Refresh fields</button></div>
      {error && <div className="task-feedback warning" role="alert">{error}</div>}{message && <div className="task-feedback success" role="status">{message}</div>}
      <div className="schema-toolbar">
        {!!access?.installations?.length && <label>Source installation<select value={namespace || access.installation.namespace} onChange={(event) => { sequence.current++; setProjection(null); setCatalog(null); setFieldIds(null); setFieldLayout(""); setFilterField(""); setFilterValue(""); setNamespace(event.target.value); setPageCursor(undefined); setRecordId(""); setSelected([]); setDraftPreview(null); }}>{access.installations.map((installation) => <option key={installation.id} value={installation.namespace}>{installation.namespace} · {installation.environment}</option>)}</select></label>}
        <label>Record type<select value={kind} onChange={(event) => { sequence.current++; setProjection(null); setFieldIds(null); setFieldLayout(""); setFilterField(""); setFilterValue(""); setEditField(""); setKind(event.target.value as CanonicalKind); setPageCursor(undefined); setSelected([]); setRecordId(""); }}>{["passengerLeg", "flightLeg", "passenger", "reservation", "reservationMembership", "itinerarySegment", "entitlement", "acceptance", "boarding", "seat", "document", "bag", "loading", "closeout", "output", "codeshare"].map((kind) => <option key={kind}>{kind}</option>)}</select></label>
        {catalog && <><label>Field layout<select value={fieldLayout} onChange={(event) => { const layout = catalog.layouts.find((layout) => layout.layoutId === event.target.value && layout.entityKind === kind); setFieldLayout(event.target.value); setFieldIds(layout ? layout.fieldIds.slice(0, 20) : null); setPageCursor(undefined); }}><option value="">All authorized fields</option>{catalog.layouts.filter((layout) => layout.entityKind === kind).map((layout) => <option key={layout.layoutId} value={layout.layoutId}>{layout.label}</option>)}</select></label>
        <label>Visible customer fields<select multiple size={Math.min(5, Math.max(2, catalog.fields.filter((field) => field.entityKind === kind).length))} value={selectedFieldIds} onChange={(event) => { const ids = Array.from(event.target.selectedOptions, (option) => option.value); const selected = [...(filterField ? [filterField] : []), ...ids.filter((id) => id !== filterField)]; if (selected.length > 20) setError("Choose at most twenty fields, including the search field."); setFieldIds(selected.slice(0, 20)); setFieldLayout(""); setPageCursor(undefined); }}>{catalog.fields.filter((field) => field.entityKind === kind).map((field) => <option key={field.fieldId} value={field.fieldId}>{field.label}</option>)}</select></label></>}
        <label>Find on this page<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Record or flight" /></label>
        <label>Search customer field<select value={filterField} onChange={(event) => { const id = event.target.value; setFilterField(id); setFieldIds((current) => current === null ? null : [...(id ? [id] : []), ...current.filter((fieldId) => fieldId !== id)].slice(0, 20)); setPageCursor(undefined); }}><option value="">No filter</option>{textFields.map((field) => <option key={field.fieldId} value={field.fieldId}>{field.label}</option>)}</select></label>
        {filterField && <label>Starts with<input value={filterValue} onChange={(event) => { setFilterValue(event.target.value); setPageCursor(undefined); }} /></label>}
      </div>
      <div className="schema-table-wrap"><table><thead><tr><th>Select</th><th>Operational record</th><th>Scope</th>{columnFields.map((field) => <th key={field.fieldId}>{field.label}</th>)}</tr></thead><tbody>{projection?.records.filter((row) => `${recordTitle(row.record)} ${row.record.id}`.toLowerCase().includes(search.toLowerCase())).map((row) => <tr key={row.record.id} className={recordId === row.record.id ? "selected" : ""}>
        <td><input aria-label={`Select ${recordTitle(row.record)}`} type="checkbox" checked={selected.includes(row.record.id)} disabled={row.record.kind !== "passengerLeg"} onChange={(event) => setSelected((current) => event.target.checked ? [...current, row.record.id] : current.filter((id) => id !== row.record.id))} /></td>
        <td><button className="link-button" onClick={() => { setRecordId(row.record.id); setEditField(""); setEditValue(""); }}>{recordTitle(row.record)}</button><small>{row.record.namespace} · revision {row.record.revision}</small>{workspace.mode === "connected" && row.record.kind === "passengerLeg" && (["checkIn", "board"] as const).map((actionName) => <small key={actionName}>{actionName === "checkIn" ? "Check-in" : "Boarding"}: {partyReadinessText(actionName, row.actions?.find((action) => action.action === actionName))}</small>)}</td><td>{row.record.scope.airline} · {row.record.scope.station}</td>
        {columnFields.map((field) => { const entry = row.fields.find((entry) => entry.fieldId === field.fieldId); return <td key={field.fieldId}>{entry ? valueText(entry.value, entry.targetLabel) : "Unavailable"}</td>; })}
      </tr>)}</tbody></table></div>
      {projection && !projection.records.length && <p className="empty">No authorized records match this view.</p>}
      <div className="schema-toolbar"><span>Schema revision {projection?.schemaRevision ?? 0} · {projection?.coverage.state ?? "unknown"} coverage</span><button disabled={busy || !projection?.nextCursor} onClick={() => setPageCursor(projection?.nextCursor ?? undefined)}>Next records</button><button disabled={busy} onClick={() => { void action(async () => { const result = await desk.request(endpoint("export")); const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: "application/json" })); const link = document.createElement("a"); link.href = url; link.download = "authorized-operational-fields.json"; link.click(); URL.revokeObjectURL(url); setMessage("Authorized field export downloaded."); }); }}>Export authorized fields</button></div>
      {workspace.mode === "connected" && kind === "passengerLeg" && <div className="schema-toolbar"><strong>{selectedRows.length} selected</strong><button disabled={busy || !!originalParty && party?.resolution !== "resolved" || !canSubmitParty("checkIn")} onClick={() => void action(() => submitParty("checkIn"))}>Check in selected</button><button disabled={busy || !!originalParty && party?.resolution !== "resolved" || !canSubmitParty("board")} onClick={() => void action(() => submitParty("board"))}>Board selected</button></div>}
    </section>
    {row && <section className="sheet"><h3>{recordTitle(row.record)}</h3><p>Fields provide information and local capture. Operational facts retain their source meaning.</p>{projection?.unavailableForms?.filter((form) => form.entityKind === row.record.kind).map((form) => <p key={form.formId} className="task-feedback warning" role="status">{form.label} is unavailable with your current field access.</p>)}<dl>{projection?.layouts.filter((layout) => layout.placement === "details" && layout.entityKind === row.record.kind).flatMap((layout) => layout.fieldIds).map((fieldId) => { const field = projection.fields.find((field) => field.fieldId === fieldId); const entry = row.fields.find((entry) => entry.fieldId === fieldId); return field && <div key={fieldId}><dt>{field.label}</dt><dd>{entry ? valueText(entry.value, entry.targetLabel) : "Unavailable"}</dd></div>; })}</dl><div className="schema-toolbar"><label>Editable field<select value={editField} onChange={(event) => { setEditField(event.target.value); setEditValue(""); setEditPresence("set"); }}><option value="">Choose a local field</option>{projection?.fields.filter((field) => field.entityKind === row.record.kind && field.owner === "local" && row.fields.some((entry) => entry.fieldId === field.fieldId)).map((field) => <option key={field.fieldId} value={field.fieldId}>{field.label}</option>)}</select></label>
      {definition && <><label>Capture state<select value={editPresence} onChange={(event) => setEditPresence(event.target.value)}><option value="set">Set value</option>{definition.nullable && <option value="null">Set none</option>}<option value="unset">Unset contribution</option></select></label>{editPresence === "set" && <label>{definition.label}{definition.type.kind === "reference" ? <select value={editValue} onChange={(event) => setEditValue(event.target.value)}><option value="">Choose approved staff</option>{staff.map((target) => <option key={target.id} value={target.id}>{target.label ?? target.id}</option>)}</select> : definition.type.kind === "boolean" ? <select value={editValue || "false"} onChange={(event) => setEditValue(event.target.value)}><option value="false">False</option><option value="true">True</option></select> : definition.type.kind === "enum" ? <select value={editValue} onChange={(event) => setEditValue(event.target.value)}><option value="">Choose a code</option>{definition.type.values.map((code) => <option key={code}>{code}</option>)}</select> : <input type={definition.type.kind === "date" ? "date" : definition.type.kind === "instant" ? "datetime-local" : "text"} value={editValue} onChange={(event) => setEditValue(event.target.value)} />}</label>}<button disabled={busy || !canEdit || !!pendingEdit} onClick={() => void action(() => saveLocal())}>Save field</button>{projection?.forms.filter((form) => form.entityKind === row.record.kind && form.fieldIds.includes(definition.fieldId)).map((form) => <button key={form.formId} disabled={busy || !canEdit || !!pendingEdit} onClick={() => void action(() => saveLocal(form.formId))}>Complete {form.label}</button>)}</>}
      </div></section>}
    {pendingEdit && access?.permissions.includes("schema.preview") && <section className="sheet"><h3>Local save recovery</h3><p>The original save may have completed. Recover it before submitting another edit.</p><button disabled={busy} onClick={() => void action(async () => { const originalParams = new URLSearchParams({ namespace: pendingEdit.entity.namespace, ...(pendingEdit.scope.runId ? { runId: pendingEdit.scope.runId } : {}) }); await desk.request(`${path}/customer-schema/edits?${originalParams}`, pendingEdit, JSON.parse(sessionStorage.getItem(namingCaptureKey(editKey)) ?? "null")); retainEdit(null); setMessage("Original local save recovered."); })}>Recover original save</button></section>}
    {(party || originalParty) && <section className="sheet"><div className="section-heading"><div><h3>Passenger request</h3><p>{(party?.action ?? originalParty?.action) === "checkIn" ? "Check-in" : "Boarding"} · {party?.progress ?? "Reply unavailable"} · {party?.outcome ?? "Recovery needed"}</p></div><button disabled={busy} onClick={() => void action(async () => {
      const id = party?.operationId ?? originalParty!.operationId;
      try { setParty(await desk.request<PartyReceipt>(`${path}/party-operations/${id}`)); }
      catch (failure) { if (!(failure instanceof RequestError && failure.status === 404 && originalParty)) throw failure; setParty(await desk.request<PartyReceipt>(`${path}/party-operations`, originalParty, JSON.parse(sessionStorage.getItem(namingCaptureKey(partyKey)) ?? "null"))); }
    })}>Recover request</button></div><ul>{party?.items.map((item) => <li key={item.itemId}>{item.passengerLegId.slice(0, 8)} · {item.status}{item.code ? ` · ${item.code}` : ""}</li>)}</ul></section>}
    {access?.canAdmin && registry && <section className="sheet"><div className="eyebrow">Schema administration</div><h3>Add a customer field</h3><form className="schema-form" onSubmit={(event) => { event.preventDefault(); void action(publishField); }}>
      <label>Stable field key<input required pattern="[a-z][a-z0-9-]{0,39}" value={fieldKey} onChange={(event) => setFieldKey(event.target.value)} /></label><label>Label<input required maxLength={160} value={label} onChange={(event) => setLabel(event.target.value)} /></label><label>Meaning<textarea required maxLength={4096} value={meaning} onChange={(event) => setMeaning(event.target.value)} /></label>
      <label>Value type<select value={type} onChange={(event) => setType(event.target.value as typeof type)}>{["text", "boolean", "integer", "decimal", "measurement", "date", "instant", "enum", "reference"].map((type) => <option key={type}>{type}</option>)}</select></label><label>Owner<select value={owner} onChange={(event) => setOwner(event.target.value as typeof owner)}><option value="local">Local capture</option><option value="provider">Provider observation</option></select></label>
      <label>Field placement<select value={placement} onChange={(event) => setPlacement(event.target.value as typeof placement)}><option value="columns">List column</option><option value="details">Record details</option></select></label>
      {owner === "local" ? <label>Sharing<select value={localScope} onChange={(event) => setLocalScope(event.target.value as typeof localScope)}><option value="tenant">Share between authorized desks</option><option value="workspace">This workspace only</option></select></label> : <label>Provider attribute<input required pattern="[A-Za-z0-9_-]{1,80}" value={sourceAttribute} onChange={(event) => setSourceAttribute(event.target.value)} /></label>}
      {type === "enum" && <label>Allowed codes<input required value={enumCodes} onChange={(event) => setEnumCodes(event.target.value)} /></label>}{type === "measurement" && <label>Unit<input required value={unit} onChange={(event) => setUnit(event.target.value)} /></label>}{owner === "local" && <label className="checkbox-label"><input type="checkbox" checked={requiredCapture} onChange={(event) => setRequiredCapture(event.target.checked)} />Require this field to complete its local capture form</label>}
      <button disabled={busy}>Publish customer field</button>
      <button type="button" disabled={busy || !access.permissions.includes("schema.preview")} onClick={() => void action(async () => { const bundle = await prepareFieldBundle(); if (bundle) { setDraftPreview(await desk.request<CustomerProjection>(endpoint("preview"), { bundle })); setMessage("Draft preview loaded with your current field permissions. The active schema is unchanged."); } })}>Preview customer field</button>
    </form>{draftPreview && <div className="schema-draft-preview"><h3>Authorized draft preview</h3><p>Draft revision {draftPreview.schemaRevision}. Only fields you may read appear.</p><ul>{draftPreview.records.filter((entry) => entry.record.kind === kind).map((entry) => <li key={entry.record.id}>{recordTitle(entry.record)}{entry.fields.map((field) => <span key={field.fieldId}> · {draftPreview.fields.find((definition) => definition.fieldId === field.fieldId)?.label}: {valueText(field.value, field.targetLabel)}</span>)}</li>)}</ul></div>}<h3>Field access</h3><p>Assign access explicitly. Permission changes apply to open views and future saves.</p><form className="schema-form" onSubmit={(event) => { event.preventDefault(); void action(async () => { const savedDraft = { ...grantDraft.current }; await desk.request(endpoint("grants"), { actorId: grantActor, permissions: grantRights, airlines: workspace.airlines, stations: workspace.stations }); if (grantDraft.current.context === savedDraft.context && grantDraft.current.version === savedDraft.version) grantDraft.current.dirty = false; setMessage("Field permissions saved."); }); }}><label>Approved tenant actor<input required value={grantActor} onChange={(event) => setGrantActor(event.target.value)} /></label><fieldset><legend>Permissions</legend>{registry.permissions.map((right) => <label key={right.id} className="checkbox-label"><input type="checkbox" checked={grantRights.includes(right.id)} onChange={(event) => { grantDraft.current.version++; grantDraft.current.dirty = true; setGrantRights((current) => event.target.checked ? [...current, right.id] : current.filter((id) => id !== right.id)); }} />{right.label}</label>)}</fieldset><button disabled={busy}>Save field permissions</button></form>
      {access.permissions.includes("source.actions.approve") && source?.bindings && <div className="schema-toolbar"><strong>Controlled passenger actions</strong>{[...new Set(source.bindings.map((binding) => binding.connectionId))].map((connectionId) => <span key={connectionId}>{(["checkIn", "board"] as const).map((actionName) => <button key={actionName} disabled={busy} onClick={() => void action(async () => { await desk.request(`${path}/connections/${connectionId}/party-approval`, { action: actionName }); setMessage(`${actionName === "checkIn" ? "Check-in" : "Boarding"} approved for this controlled source.`); })}>Approve {actionName === "checkIn" ? "check-in" : "boarding"}</button>)}</span>)}</div>}
    </section>}
  </div>;
}
