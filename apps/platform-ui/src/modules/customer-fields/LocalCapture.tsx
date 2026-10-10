import { useEffect, useState, useSyncExternalStore } from "react";
import { Link } from "react-router";
import type { CustomerProjection, FieldDefinition, StaffTarget } from "@airline/contracts";
import { Button, FormField, Input, Notice, Panel, Select, Spinner } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import { LocalCaptureController } from "./capture-controller";
import { instantOccurrences } from "./field-values";
import { fieldEntityKey, type OperationalFieldsController } from "./fields-controller";
import styles from "./Fields.module.css";

export function LocalCapture({ fields, row }: { fields: OperationalFieldsController; row: CustomerProjection["records"][number] }) {
  const context = useModuleContext(), [controller, setController] = useState<LocalCaptureController>(), [problem, setProblem] = useState("");
  const key = fieldEntityKey(row.record);
  useEffect(() => {
    let owner: LocalCaptureController;
    try {
      owner = new LocalCaptureController({ fields, row, workspaceId: context.workspace.id, actorId: context.actorId, transport: context.transport, originals: context.originals, captureNaming: () => context.naming.capture() });
      setController(owner); setProblem("");
    } catch (failure) { setProblem(failure instanceof Error ? failure.message : "Capture preparation is unavailable."); return; }
    return owner.dispose;
  }, [fields, key, context.originals, context.naming, context.transport]);
  return problem ? <Notice title="Local capture unavailable" tone="warning">{problem}</Notice> : controller ? <Capture controller={controller} fields={fields} /> : <Spinner label="Opening local capture" />;
}
function Capture({ controller, fields }: { controller: LocalCaptureController; fields: OperationalFieldsController }) {
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot), options = controller.fields(), forms = controller.forms(), row = controller.row(), original = controller.original();
  const form = forms.find(form => form.formId === state.formId), editable = form ? options.filter(field => form.fieldIds.includes(field.fieldId)) : options;
  const unavailable = fields.snapshot().catalog?.unavailableForms?.filter(form => form.entityKind === row?.record.kind) ?? [];
  return <Panel title="Local capture" description="These contributions record local information. Form requirements apply to this capture.">
    <div className={styles.grid}>
      <FormField id="local-contribution-scope" label="Local contribution scope">{props => <Select {...props} value={state.localScope} placeholder="Select a contribution scope" options={[{ value: "tenant", label: "Tenant" }, { value: "workspace", label: "Workspace" }]} onValueChange={controller.chooseScope} />}</FormField>
      <FormField id="local-capture-form" label="Local capture form">{props => <Select {...props} value={state.formId} disabled={!state.localScope} options={[{ value: "none", label: "No form" }, ...forms.map(form => ({ value: form.formId, label: form.label }))]} onValueChange={controller.chooseForm} />}</FormField>
    </div>
    {original && <Notice title="Original local capture retained" tone="warning">{original.message} <Link to="/originals">Review original operations</Link></Notice>}
    {state.error && <Notice title="Review local capture" tone="danger">{state.error}</Notice>}
    {state.message && <Notice title={state.message} tone="success" />}
    {state.loadingTargets && <Spinner label="Loading approved reference targets" />}
    {unavailable.map(form => <Notice key={form.formId} title={`${form.label} unavailable`} tone="warning">Current authority does not expose every required input.</Notice>)}
    {state.localScope && !editable.length && <p>No currently authorized local inputs appear in this value mask. Choose authorized columns to inspect another local input.</p>}
    <div className={styles.captureFields}>{editable.map(field => <Editor key={field.fieldId} field={field} controller={controller} targets={state.targets} required={form?.requiredFieldIds.includes(field.fieldId) ?? false} />)}</div>
    <div className={styles.actions}><Button loading={state.busy} disabled={!state.localScope || !editable.length || !!original || state.loadingTargets} onClick={() => void controller.save()}>Save local capture</Button><Button variant="secondary" disabled={state.busy} onClick={controller.reviewCurrent}>Review current values</Button></div>
  </Panel>;
}
function Editor({ field, controller, targets, required }: { field: FieldDefinition; controller: LocalCaptureController; targets: StaffTarget[]; required: boolean }) {
  const draft = controller.draft(field), type = field.type, id = `local-${field.fieldId}`;
  let occurrences: string[] = [];
  if (type.kind === "instant" && draft.mode === "known") try { occurrences = instantOccurrences(draft.value, draft.zone); } catch { /* Save reports an invalid stated wall time. */ }
  const setValue = (value: string) => controller.update(field, { value });
  const options = type.kind === "boolean" ? [{ value: "true", label: "True" }, { value: "false", label: "False" }]
    : type.kind === "enum" ? type.values.map(value => ({ value, label: value })) : [];
  return <fieldset className={styles.captureField}><legend>{field.label}{required ? " · required by form" : ""}</legend>
    <p className={styles.hint}>{field.meaning} · {field.localScope} contribution · definition {field.definitionRevision}</p>
    <FormField id={`${id}-state`} label={`${field.label} value state`}>{props => <Select {...props} value={draft.mode} options={[{ value: "keep", label: "Keep current" }, { value: "known", label: "Known value" }, ...(field.nullable ? [{ value: "null", label: "Null" }] : []), { value: "unset", label: "Unset" }]} onValueChange={value => { if (value === "keep" || value === "known" || value === "null" || value === "unset") controller.update(field, { mode: value }); }} />}</FormField>
    {draft.mode === "known" && <>
      {(type.kind === "boolean" || type.kind === "enum") ? <FormField id={`${id}-value`} label={`${field.label} value`}>{props => <Select {...props} value={draft.value} options={options} placeholder="Choose a value" onValueChange={setValue} />}</FormField>
        : type.kind === "reference" ? <FormField id={`${id}-target`} label={`${field.label} approved target`}>{props => <Select {...props} value={draft.value} placeholder="Choose an approved staff target" options={type.targetKinds.includes("staffActor") ? targets.filter(target => target.available && target.tenantId === field.tenantId && target.namespace === type.namespace).map(target => ({ value: target.id, label: `${target.label ?? target.id} · ${target.namespace} / ${target.id}` })) : []} onValueChange={setValue} />}</FormField>
          : type.kind === "instant" ? <>
            <FormField id={`${id}-local-time`} label={`${field.label} local time`}>{props => <Input {...props} type="datetime-local" step="0.001" value={draft.value} onChange={event => setValue(event.target.value)} />}</FormField>
            <FormField id={`${id}-zone`} label={`${field.label} time zone`}>{props => <Input {...props} value={draft.zone} onChange={event => controller.update(field, { zone: event.target.value })} />}</FormField>
            {occurrences.length > 1 && <FormField id={`${id}-occurrence`} label={`${field.label} UTC occurrence`} hint="This wall time occurs twice in the stated zone.">{props => <Select {...props} value={draft.occurrence} placeholder="Choose a UTC occurrence" options={occurrences.map(value => ({ value, label: value }))} onValueChange={occurrence => controller.update(field, { occurrence })} />}</FormField>}
          </>
            : <FormField id={`${id}-value`} label={`${field.label} value`} hint={type.kind === "measurement" ? `Fixed unit ${type.unit} · conversion ${type.conversion} · rounding ${type.rounding}` : type.kind === "integer" ? `Integer ${type.minimum} to ${type.maximum}` : type.kind === "decimal" ? `Exact decimal · precision ${type.precision} · scale ${type.scale}` : undefined}>{props => <Input {...props} type={type.kind === "date" ? "date" : "text"} inputMode={type.kind === "integer" ? "numeric" : type.kind === "decimal" || type.kind === "measurement" ? "decimal" : undefined} value={draft.value} onChange={event => setValue(event.target.value)} />}</FormField>}
    </>}
  </fieldset>;
}
