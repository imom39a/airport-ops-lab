import type { CustomerProjection, FieldValue } from "@airline/contracts";
import { Notice, Panel } from "@airline/ui";
import { fieldKindLabels, fieldRecordTitle } from "./fields-controller";
import styles from "./Fields.module.css";

export function fieldValueLabel(value: FieldValue | undefined, targetLabel?: string, describeKnown = false): string {
  if (!value) return "Unavailable for this record";
  if (value.state === "unset") return "Unset";
  if (value.state === "null") return "Null";
  if (value.state === "unavailable") return `Unavailable · ${value.reason}`;
  if (value.state === "quarantined") return `Quarantined · ${value.code}`;
  const typed = value.value;
  let label: string;
  if (typed.type === "reference") label = `${targetLabel ? targetLabel + " · " : ""}${typed.value.tenantId} / ${typed.value.namespace} / ${typed.value.kind} / ${typed.value.id}`;
  else if (typed.type === "measurement") label = `${typed.value} ${typed.unit}`;
  else if (typed.type === "boolean") label = typed.value ? "True" : "False";
  else if (typed.type === "text" && typed.value === "") return "Known · Empty text";
  else label = String(typed.value);
  return describeKnown ? `Known · ${label}` : label;
}
const factLabel = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/^./, value => value.toUpperCase());
const factValue = (value: unknown): string => value === undefined ? "Unavailable" : value === null ? "Null" : value === "" ? "Empty text" : typeof value === "object" ? JSON.stringify(value) : typeof value === "boolean" ? value ? "True" : "False" : String(value);
type Provenance = NonNullable<CustomerProjection["records"][number]["record"]["provenance"]>;
function ProviderProvenance({ value }: { value: Provenance | undefined }) {
  return <div><h3>Provider provenance</h3>{value ? <dl className={styles.recordFacts}>{Object.entries(value).map(([key, fact]) => <div key={key}><dt>{factLabel(key)}</dt><dd>{factValue(fact)}</dd></div>)}</dl> : <p className={styles.hint}>Provider provenance is unavailable.</p>}</div>;
}
/** Render only the selected strict projection. Missing core facts receive no policy defaults. */
export function RecordDetails({ projection, row }: { projection: CustomerProjection; row: CustomerProjection["records"][number] }) {
  const record = row.record;
  return <Panel title="Operational record details" description={fieldRecordTitle(record)}>
    <dl className={styles.recordFacts}>
      <div><dt>Tenant</dt><dd>{record.tenantId}</dd></div><div><dt>Namespace</dt><dd>{record.namespace}</dd></div><div><dt>Record type</dt><dd>{fieldKindLabels[record.kind]}</dd></div><div><dt>Record ID</dt><dd>{record.id}</dd></div>
      <div><dt>Airline</dt><dd>{record.scope.airline}</dd></div><div><dt>Station</dt><dd>{record.scope.station}</dd></div><div><dt>Record revision</dt><dd>{record.revision}</dd></div>
      <div><dt>Tenant contribution revision</dt><dd>{factValue(row.contributionRevisions?.tenant)}</dd></div><div><dt>Workspace contribution revision</dt><dd>{factValue(row.contributionRevisions?.workspace)}</dd></div>
      {Object.entries(record.data).map(([key, value]) => <div key={`core:${key}`}><dt>{factLabel(key)}</dt><dd>{factValue(value)}</dd></div>)}
      {Object.entries(record.relationships).map(([key, value]) => <div key={`relation:${key}`}><dt>{factLabel(key)}</dt><dd>{value.tenantId} / {value.namespace} / {value.kind} / {value.id}</dd></div>)}
    </dl>
    <ProviderProvenance value={record.provenance} />
    {projection.unavailableForms?.filter(form => form.entityKind === record.kind).map(form => <Notice key={form.formId} title={`${form.label} unavailable`} tone="warning">Current field access does not permit this local capture form.</Notice>)}
    <div className={styles.captureFields}>{projection.fields.map(field => {
      const entry = row.fields.find(value => value.fieldId === field.fieldId);
      return <section key={field.fieldId} className={styles.captureField}><h3>{field.label}</h3><p className={styles.hint}>{field.meaning}</p><p className={styles.typedValue}>{fieldValueLabel(entry?.value, entry?.targetLabel, true)}</p>
        <dl className={styles.recordFacts}><div><dt>Field ID</dt><dd>{field.fieldId}</dd></div><div><dt>Definition revision</dt><dd>{entry?.definitionRevision ?? field.definitionRevision}</dd></div><div><dt>Owner</dt><dd>{field.owner === "local" ? `Local · ${field.localScope}` : "Provider"}</dd></div>
          {entry?.contribution && <><div><dt>Contribution revision</dt><dd>{entry.contribution.revision}</dd></div><div><dt>Updated at</dt><dd>{entry.contribution.updatedAt}</dd></div>{entry.contribution.actorId && <div><dt>Captured by</dt><dd>{entry.contribution.actorId}</dd></div>}</>}
          {entry?.derivation && <div><dt>Derivation</dt><dd>{entry.derivation.fieldId} · definition {entry.derivation.definitionRevision}</dd></div>}
        </dl>{entry?.provenance && <ProviderProvenance value={entry.provenance} />}
      </section>;
    })}</div>
  </Panel>;
}
