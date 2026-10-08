import { Button, Checkbox, FormField, Input, Label } from "@airline/ui";
import type { SchemaAdministrationController, SchemaAdministrationState } from "./schema-controller";
import styles from "./Fields.module.css";

export function PermissionEditor({ state, controller }: { state: SchemaAdministrationState; controller: SchemaAdministrationController }) {
  const draft = state.permissionDraft;
  const current = state.grants.find(grant => grant.actorId === draft.actorId && !grant.revoked);
  return <form className={styles.form} onSubmit={event => { event.preventDefault(); void controller.savePermissions(); }}>
    <div className={styles.grid}>
      <FormField id="schema-permission-actor" label="Approved tenant actor" hint="Use a currently registered member of this tenant.">{props => <Input {...props} required maxLength={160} value={draft.actorId} onChange={event => controller.choosePermissionActor(event.target.value)} />}</FormField>
      <FormField id="schema-permission-airlines" label="Permission airline scope" hint="Comma-separated airlines. Empty scope grants no record access.">{props => <Input {...props} maxLength={4096} value={draft.airlines} onChange={event => controller.updatePermission({ airlines: event.target.value })} />}</FormField>
      <FormField id="schema-permission-stations" label="Permission station scope" hint="Delegate only your current administration scope.">{props => <Input {...props} maxLength={4096} value={draft.stations} onChange={event => controller.updatePermission({ stations: event.target.value })} />}</FormField>
    </div>
    <p className={styles.hint}><strong>Current saved permissions:</strong> {current?.permissions.length ? current.permissions.map(id => state.registry?.permissions.find(right => right.id === id)?.label ?? id).join(", ") : "None"}. {state.permissionDirty ? "The editable choices below are a newer unsaved draft." : "The editable choices below reflect the saved grant."}</p>
    <fieldset className={styles.permissions}><legend>Explicit installation permissions</legend>{state.registry?.permissions.map(right => <div className={styles.choice} key={right.id}><Checkbox id={`schema-right-${right.id}`} checked={draft.permissions.includes(right.id)} onCheckedChange={value => controller.updatePermission({ permissions: value === true ? [...draft.permissions, right.id] : draft.permissions.filter(id => id !== right.id) })} /><Label htmlFor={`schema-right-${right.id}`}>{right.label}</Label></div>)}</fieldset>
    {state.permissionOriginal && <p className={styles.hint}>An original permission request is retained for {state.permissionOriginal.namespace}. A changed draft cannot replace it.</p>}
    {state.permissionStorageProblem && <p className={styles.hint}>The retained permission request could not be read. Review its original evidence before another permission change.</p>}
    <div className={styles.actions}><Button type="submit" loading={state.permissionPending} disabled={!!state.permissionOriginal || state.permissionStorageProblem}>Save field permissions</Button><Button variant="secondary" disabled={state.permissionPending || !!state.permissionOriginal || state.permissionStorageProblem || !current} onClick={() => void controller.revokePermissions()}>Revoke installation permissions</Button>{state.permissionOriginal && <Button variant="secondary" disabled={state.permissionPending} onClick={() => void controller.readBackPermissions()}>Read back original permissions</Button>}</div>
  </form>;
}
