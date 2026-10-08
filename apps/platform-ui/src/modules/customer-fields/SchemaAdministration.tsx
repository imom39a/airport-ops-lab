import { Notice, Panel, Table } from "@airline/ui";
import { FieldDefinitionForm } from "./FieldDefinitionForm";
import { PermissionEditor } from "./PermissionEditor";
import type { SchemaAdministrationController, SchemaAdministrationState } from "./schema-controller";
import styles from "./Fields.module.css";

export function SchemaAdministration({ state, controller }: { state: SchemaAdministrationState; controller: SchemaAdministrationController }) {
  const previewFields = state.preview?.fields.filter(field => field.entityKind === state.draft.kind) ?? [];
  const previewRecords = state.preview?.records.filter(row => row.record.kind === state.draft.kind) ?? [];
  return <div className={styles.stack}>
    <Panel title="Add a customer field" description="Prepare bounded information for the selected installation. Publication creates an immutable release."><FieldDefinitionForm state={state} controller={controller} /></Panel>
    <Panel title="Installation permissions" description={`Explicit grants belong to ${state.context?.installation.namespace} in ${state.context?.installation.environment}. Metadata duties do not grant data or action permissions.`}><PermissionEditor state={state} controller={controller} /></Panel>
    {state.registry?.bundle && <Panel title="Published definitions" description={`Active schema revision ${state.registry.activeRevision}.`}><Table caption="Published customer definitions" regionClassName={styles.tableRegion}><thead><tr><th>Field</th><th>Meaning</th><th>Type</th><th>Owner</th><th>Placement</th></tr></thead><tbody>{state.registry.bundle.fields.map(field => <tr key={field.fieldId}><td>{field.label}<small className={styles.identity}>{field.fieldId}</small></td><td>{field.meaning}</td><td>{field.type.kind}</td><td>{field.owner}</td><td>{state.registry!.bundle!.layouts.filter(layout => layout.fieldIds.includes(field.fieldId)).map(layout => layout.placement).join(", ") || "Unplaced"}</td></tr>)}</tbody></Table></Panel>}
    {state.preview && <Panel title="Authorized draft preview" description={`Draft revision ${state.preview.schemaRevision}; the active release is unchanged.`}><Table caption="Authorized draft values" regionClassName={styles.tableRegion}><thead><tr><th>Record</th>{previewFields.map(field => <th key={field.fieldId}>{field.label}</th>)}</tr></thead><tbody>{previewRecords.map(row => <tr key={row.record.id}><td>{row.record.kind}<small className={styles.identity}>{row.record.id}</small></td>{previewFields.map(field => { const entry = row.fields.find(value => value.fieldId === field.fieldId); return <td key={field.fieldId}>{entry?.value.state === "known" ? entry.value.value.type === "reference" ? entry.targetLabel ?? entry.value.value.value.id : entry.value.value.type === "measurement" ? `${entry.value.value.value} ${entry.value.value.unit}` : String(entry.value.value.value) : entry?.value.state === "null" ? "None" : entry?.value.state === "unset" ? "Not captured" : entry?.value.state === "quarantined" ? "Mapping needs review" : "Unavailable"}</td>; })}</tr>)}</tbody></Table>{!previewRecords.length && <p>No authorized records appear in this draft preview.</p>}</Panel>}
    {state.message && <Notice tone="success" title="Schema result">{state.message}</Notice>}
  </div>;
}
