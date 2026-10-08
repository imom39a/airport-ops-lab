import { canonicalKindSchema } from "@airline/contracts";
import { customerFieldRights, type CustomerFieldDraft } from "@airline/operational-client";
import { Button, Checkbox, FormField, Input, Label, Select, Textarea } from "@airline/ui";
import type { SchemaAdministrationController, SchemaAdministrationState } from "./schema-controller";
import styles from "./Fields.module.css";

const kinds = [
  { value: "passengerLeg", label: "Passenger leg" }, { value: "flightLeg", label: "Flight leg" }, { value: "passenger", label: "Passenger" }, { value: "reservation", label: "Reservation" },
  { value: "reservationMembership", label: "Reservation membership" }, { value: "itinerarySegment", label: "Itinerary segment" }, { value: "entitlement", label: "Entitlement" },
  { value: "acceptance", label: "Acceptance" }, { value: "boarding", label: "Boarding" }, { value: "seat", label: "Seat" }, { value: "document", label: "Document" },
  { value: "bag", label: "Bag" }, { value: "loading", label: "Loading" }, { value: "closeout", label: "Closeout" }, { value: "output", label: "Output" }, { value: "codeshare", label: "Codeshare" },
];
const types: { value: CustomerFieldDraft["type"]; label: string }[] = [{ value: "text", label: "Text" }, { value: "boolean", label: "Boolean" }, { value: "integer", label: "Integer" }, { value: "decimal", label: "Decimal" }, { value: "measurement", label: "Measurement" }, { value: "date", label: "Date" }, { value: "instant", label: "Instant" }, { value: "enum", label: "Enum" }, { value: "reference", label: "Reference" }];

export function FieldDefinitionForm({ state, controller }: { state: SchemaAdministrationState; controller: SchemaAdministrationController }) {
  const draft = state.draft, update = controller.updateField;
  return <form className={styles.form} onSubmit={event => { event.preventDefault(); void controller.publishField(); }}>
    <div className={styles.grid}>
      <FormField id="schema-record-kind" label="Record type">{props => <Select {...props} value={draft.kind} options={kinds} onValueChange={value => update({ kind: canonicalKindSchema.parse(value) })} />}</FormField>
      <FormField id="schema-field-key" label="Stable field key" hint="Stable identities retain their original meaning.">{props => <Input {...props} required pattern="[a-z][a-z0-9-]{0,39}" maxLength={40} value={draft.key} onChange={event => update({ key: event.target.value })} />}</FormField>
      <FormField id="schema-field-label" label="Label">{props => <Input {...props} required maxLength={160} value={draft.label} onChange={event => update({ label: event.target.value })} />}</FormField>
      <FormField id="schema-field-type" label="Value type">{props => <Select {...props} value={draft.type} options={types} onValueChange={value => { const type = types.find(type => type.value === value); if (type) update({ type: type.value }); }} />}</FormField>
    </div>
    <FormField id="schema-field-meaning" label="Meaning">{props => <Textarea {...props} required maxLength={4096} value={draft.meaning} onChange={event => update({ meaning: event.target.value })} />}</FormField>
    <div className={styles.grid}>
      <FormField id="schema-field-owner" label="Owner">{props => <Select {...props} value={draft.owner} options={[{ value: "local", label: "Local capture" }, { value: "provider", label: "Provider observation" }]} onValueChange={value => { if (value === "local" || value === "provider") update({ owner: value }); }} />}</FormField>
      <FormField id="schema-field-placement" label="Field placement">{props => <Select {...props} value={draft.placement} options={[{ value: "columns", label: "List column" }, { value: "details", label: "Record details" }]} onValueChange={value => { if (value === "columns" || value === "details") update({ placement: value }); }} />}</FormField>
      {draft.owner === "local" ? <FormField id="schema-field-sharing" label="Sharing">{props => <Select {...props} value={draft.localScope} options={[{ value: "tenant", label: "Share between authorized desks" }, { value: "workspace", label: "This workspace only" }]} onValueChange={value => { if (value === "tenant" || value === "workspace") update({ localScope: value }); }} />}</FormField>
        : <FormField id="schema-provider-attribute" label="Provider attribute">{props => <Input {...props} required pattern="[A-Za-z0-9_-]{1,80}" maxLength={80} value={draft.sourceAttribute} onChange={event => update({ sourceAttribute: event.target.value })} />}</FormField>}
      {draft.type === "enum" && <FormField id="schema-enum-codes" label="Allowed codes">{props => <Input {...props} required value={draft.enumCodes} onChange={event => update({ enumCodes: event.target.value })} />}</FormField>}
      {draft.type === "measurement" && <FormField id="schema-measurement-unit" label="Unit">{props => <Input {...props} required maxLength={160} value={draft.unit} onChange={event => update({ unit: event.target.value })} />}</FormField>}
    </div>
    {draft.owner === "local" && <div className={styles.choice}><Checkbox id="schema-capture-required" checked={draft.requiredCapture} onCheckedChange={value => update({ requiredCapture: value === true })} /><Label htmlFor="schema-capture-required">Require this field to complete its local capture form</Label></div>}
    <p className={styles.hint}>Fields provide information and local capture. They retain separate {customerFieldRights.join(", ")} permissions. Operational policy and actions keep their own authority.</p>
    {state.publicationOriginal && <p className={styles.hint}>An original publication request is retained for {state.publicationOriginal.installation.namespace}. Its captured release remains separate from this editable draft.</p>}
    {state.publicationStorageProblem && <p className={styles.hint}>The retained publication evidence could not be read. Review that original evidence before another publication.</p>}
    <div className={styles.actions}><Button type="submit" loading={state.pending} disabled={!!state.publicationOriginal || state.publicationStorageProblem}>Publish customer field</Button><Button variant="secondary" disabled={state.pending || !!state.publicationOriginal || state.publicationStorageProblem || !state.context?.permissions.includes("schema.preview")} onClick={() => void controller.previewField()}>Preview customer field</Button>{state.publicationOriginal && <Button variant="secondary" disabled={state.pending} onClick={() => void controller.readBackPublication()}>Read back original publication</Button>}</div>
  </form>;
}
